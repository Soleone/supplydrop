"""Run with blender -b --python-exit-code 1 -P test/creature_floor_test.py."""
import json
from pathlib import Path
import runpy
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import bpy
import numpy as np

mesh = Path(__file__).resolve().parents[1] / 'mesh'
sys.path[:0] = [str(mesh), str(mesh / 'creature')]
import contact_sheet
from plant import LEGS, slide, solve
from reptile import sideways

# Exercise the real GLB and FBX bake without rendering a preview.
contact_sheet.use_cycles = contact_sheet.render_preview = lambda *args: None


def last_keys(glb):
    """How many keys each clip of a GLB has and the second of its last one."""
    data = glb.read_bytes()
    scene = json.loads(data[20:20 + struct.unpack('<I', data[12:16])[0]])
    times = {a['name']: [scene['accessors'][s['input']] for s in a['samplers']] for a in scene['animations']}
    return {name: (max(t['count'] for t in ts), max(t['max'][0] for t in ts)) for name, ts in times.items()}


def fixture(folder):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    v = np.array([[0., 0., 0.], [1., 0., 0.], [0., 0., 1.]])
    body = bpy.data.meshes.new('Triangle')
    body.from_pydata(v, [], [(0, 1, 2)])
    bpy.context.collection.objects.link(bpy.data.objects.new('Creature', body))
    material = bpy.data.materials.new('Skin')
    material.use_nodes = True
    for name in ('T_Test_BaseColor', 'T_Test-R-T_Test'):
        material.node_tree.nodes.new('ShaderNodeTexImage').image = bpy.data.images.new(name, 2, 2)
    body.materials.append(material)
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'mouth.blend'))
    bind = np.eye(4)[None]
    np.savez(folder / 'rigged.npz', names=['Root'], parents=[-1], bind=bind,
             skin_v=v, skin_w=np.ones((3, 1)), fused=[])
    M = np.tile(bind, (3, 1, 1, 1))
    M[1, 0, :3, 3] = [0.003, 0, -0.01234]
    P = v + M[:, :, :3, 3]
    drift = slide(P, {p: np.ones(3, bool) for p in LEGS}, 0, {p: [0] for p in LEGS})
    assert drift == 3
    leg = np.tile(bind, (1, 3, 1, 1))
    leg[0, 1, 0, 3] = 1
    leg[0, 2, :3, 3] = [1, 1, 0]
    _, miss = solve(leg, (0, 1, 2, 2), np.array([[1, -1, 0]]))
    assert np.isclose(miss[0], 2)
    facts = dict(frames=3, loops=True, lowest_mm=-12.3, stretched=0.01)
    clips = dict(Idle=dict(facts, crouch=0.04, metres_per_second=0, slip_mm=drift),
                 Walk=dict(facts, metres_per_second=1.25, slip_mm=round(float(miss[0]), 2)))
    # Walk already ends on its first frame. Trot leaves that frame to the bake.
    clips['Trot'] = dict(clips['Walk'], frames=2)
    for name, facts in clips.items():
        np.savez(folder / f'{name}.npz', M=M[:facts['frames']], P=P[:facts['frames']])
    (folder / 'clips.json').write_text(json.dumps(clips))
    return clips


with TemporaryDirectory() as tmp:
    folder = Path(tmp)
    clips = fixture(folder)
    for scale in (0.5, 1, 2):
        sys.argv = ['blender', '--', tmp, str(scale)]
        runpy.run_path(str(mesh / 'creature/bake.py'))
        output = json.loads((folder / 'rigged.json').read_text())
        assert output['size_m'] == [scale, 0, scale]
        for keys, end in last_keys(folder / 'rigged.glb').values():
            assert keys == 3 and np.isclose(end, 2 / 24)
        for name, before in clips.items():
            after = output['clips'][name]
            assert after['lowest_mm'] == round(-12.34 * scale, 1)
            assert after['slip_mm'] == before['slip_mm'] * scale
            assert after['metres_per_second'] == before['metres_per_second'] * scale
            for key in ('frames', 'loops', 'stretched', 'crouch'):
                assert after.get(key) == before.get(key)
            for key in ('lowest_mm', 'slip_mm', 'metres_per_second'):
                assert after['working'][key] == before[key]
        # The FBX is in centimeters down to its bones and keys, so that Unreal needs no scaled bone. Same size and motion as before.
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.fbx(filepath=str(folder / 'rigged.fbx'), automatic_bone_orientation=False)
        rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
        skin = next(o for o in bpy.data.objects if o.type == 'MESH')
        assert np.allclose(rig.matrix_world.to_scale(), .01)
        assert np.allclose(np.ptp([skin.matrix_world @ v.co for v in skin.data.vertices], 0), [scale, 0, scale], atol=1e-4)
        rig.animation_data.action = next(a for a in bpy.data.actions if 'Walk' in a.name)
        rig.animation_data.action_slot = rig.animation_data.action.slots[0]
        first = int(rig.animation_data.action.frame_range[0])
        places = []
        for frame in (first, first + 1):
            bpy.context.scene.frame_set(frame)
            places.append(np.array(rig.matrix_world @ rig.pose.bones['Root'].matrix.translation))
        assert np.allclose(places[1] - places[0], np.array([.003, 0, -.01234]) * scale, atol=1e-5), places
        assert output['clips']['Idle']['slip_kind'] == 'stance_drift'
        assert output['clips']['Walk']['slip_kind'] == 'target_miss'

    # Snake and naga use a lateral distance, already in working millimeters.
    spine = SimpleNamespace(y=range(8), rest=np.zeros((8, 3)))
    M = np.load(folder / 'Walk.npz')['M']
    lateral = sideways(spine, np.tile(M, (1, 8, 1, 1)), 0)
    assert lateral == 3
    snake = dict(Idle=dict(clips['Walk'], metres_per_second=0, slip_mm=0),
                 Slither=dict(clips['Walk'], slip_mm=lateral))
    (folder / 'Walk.npz').rename(folder / 'Slither.npz')
    (folder / 'clips.json').write_text(json.dumps(snake))
    sys.argv = ['blender', '--', tmp, '2']
    runpy.run_path(str(mesh / 'creature/bake.py'))
    report = json.loads((folder / 'rigged.json').read_text())['clips']
    assert report['Slither']['slip_kind'] == 'lateral_drift'
    assert report['Slither']['slip_mm'] == 6
    assert report['Idle']['slip_kind'] is None
