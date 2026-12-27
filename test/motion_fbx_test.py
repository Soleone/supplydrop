"""Run with blender -b --python-exit-code 1 -P test/motion_fbx_test.py."""
import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory

import bpy

FOLLOWS = {'ik_foot_l': 'foot_l', 'ik_foot_r': 'foot_r', 'ik_hand_gun': 'hand_r', 'ik_hand_l': 'hand_l', 'ik_hand_r': 'hand_r'}
PARENTS = {'ik_hand_l': 'ik_hand_gun', 'ik_hand_r': 'ik_hand_gun'}


def walk(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig = bpy.data.objects.new('Manny', bpy.data.armatures.new('Manny'))
    body = bpy.data.objects.new('Body', bpy.data.meshes.new('Body'))
    for obj in (rig, body):
        bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    places = {'root': 0, 'foot_l': 1, 'foot_r': 2, 'hand_l': 3, 'hand_r': 4}
    for name in ('root', 'foot_l', 'foot_r', 'hand_l', 'hand_r', *FOLLOWS):
        bone = rig.data.edit_bones.new(name)
        x = places[FOLLOWS.get(name, name)]
        bone.head, bone.tail = (x, 0, 0), (x, 0, 1)
        if name != 'root':
            bone.parent = rig.data.edit_bones[PARENTS.get(name, 'root')]
    bpy.ops.object.mode_set(mode='OBJECT')
    body.data.from_pydata([(0, 0, 0), (1, 0, 0), (0, 0, 1)], [], [(0, 1, 2)])
    body.vertex_groups.new(name='root').add([0, 1, 2], 1, 'REPLACE')
    body.modifiers.new('Rig', 'ARMATURE').object = rig
    body.parent = rig
    for index, name in enumerate(('root', 'foot_l', 'foot_r', 'hand_l', 'hand_r')):
        bone = rig.pose.bones[name]
        for frame in (1, 5):
            bone.location = (0, .1 * index * frame, .05 * frame)
            bone.rotation_quaternion = (1, .1 * frame, .05 * index, 0)
            bone.keyframe_insert('location', frame=frame)
            bone.keyframe_insert('rotation_quaternion', frame=frame)
    bpy.context.scene.render.fps = 30
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1, 5
    bpy.ops.export_scene.gltf(filepath=str(path), export_animation_mode='ACTIVE_ACTIONS')


with TemporaryDirectory() as folder:
    clip, out = Path(folder, 'walk.glb'), Path(folder, 'walk.fbx')
    walk(clip)
    sys.argv = ['fbx.py', '--', str(clip), str(out)]
    runpy.run_path(str(Path(__file__).resolve().parents[1] / 'motion/fbx.py'))
    frames = json.loads(out.with_suffix('.json').read_text())['frames']
    assert len(frames) == 5 and out.stat().st_size
    for frame in frames:
        for helper, bone in FOLLOWS.items():
            assert max(abs(a - b) for a, b in zip(frame[helper], frame[bone])) < 1e-3, (helper, frame[helper], frame[bone])
    assert abs(frames[0]['foot_l'][1] - frames[-1]['foot_l'][1]) + abs(frames[0]['foot_l'][2] - frames[-1]['foot_l'][2]) > 1
    # The FBX has to say the same as the poses beside it.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(out))
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    for frame in (1, 5):
        bpy.context.scene.frame_set(frame)
        for helper, bone in FOLLOWS.items():
            apart = (rig.matrix_world @ rig.pose.bones[helper].head - rig.matrix_world @ rig.pose.bones[bone].head).length
            assert apart < 1e-3, (helper, apart)
print('motion_fbx_test passed')
