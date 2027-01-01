"""Shows what a finished creature does, for a check that only sees pictures.
blender -b -P moves.py -- rigged.glb moves.png    a row for each clip, with the moments of it that differ most, in order.
Writes moves.json beside it: how far any point of the skin gets from where the clip began, as a part of the creature's size."""
import json, math, sys
from pathlib import Path
import bpy, numpy as np
from mathutils import Vector
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import contact_sheet
MOMENTS, TILE = 6, 320

def moments(P):
    """Each is the frame that looks least like those already chosen, so no strike falls between two of them."""
    chosen = [0]
    far = np.linalg.norm(P - P[0], axis=-1).max(1)
    while len(chosen) < min(MOMENTS, len(P)):
        chosen.append(int(far.argmax()))
        far = np.minimum(far, np.linalg.norm(P - P[chosen[-1]], axis=-1).max(1))
    return sorted(chosen)

def main(source, out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)
    scene = bpy.context.scene
    rig = next(o for o in scene.objects if o.type == 'ARMATURE')
    skins = [o for o in scene.objects if o.type == 'MESH' and o.find_armature()]
    for o in scene.objects:
        o.hide_render = o.type == 'MESH' and o not in skins
    def points(frame):
        scene.frame_set(frame)
        graph, out = bpy.context.evaluated_depsgraph_get(), []
        for o in skins:
            e = o.evaluated_get(graph)
            co = np.empty(3 * len(e.data.vertices), np.float32)
            e.data.vertices.foreach_get('co', co)
            M = np.array(e.matrix_world)
            out.append(co.reshape(-1, 3)[::10] @ M[:3, :3].T + M[:3, 3])
        return np.concatenate(out)
    contact_sheet.use_cycles(8)
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = TILE
    scene.world = bpy.data.worlds.new('grey')
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (.45, .45, .47, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.type = 'ORTHO'
    for o in (sun, camera):
        scene.collection.objects.link(o)
    scene.camera = camera
    # from its front left
    way = Vector((math.sin(math.radians(50)) * math.cos(math.radians(15)), -math.cos(math.radians(50)) * math.cos(math.radians(15)), math.sin(math.radians(15))))
    camera.rotation_euler = way.to_track_quat('Z', 'Y').to_euler()
    # its right, up and back
    facing = np.array(camera.rotation_euler.to_matrix())
    shot = out.with_name(f'{out.stem}-shot.png')
    rows, travel = [], {}
    tracks = rig.animation_data.nla_tracks
    rig.animation_data.action = None
    for track in tracks:
        track.mute = True
    for track in tracks:
        track.mute = False
        first, last = (round(x) for x in track.strips[0].action.frame_range)
        P = np.array([points(f) for f in range(first, last + 1)])
        travel[track.name] = round(float(np.linalg.norm(P - P[0], axis=-1).max() / np.ptp(P[0], 0).max()), 3)
        chosen = moments(P)
        # as large as all its moments fit
        seen = P[chosen].reshape(-1, 3) @ facing
        low, high = seen.min(0), seen.max(0)
        size = float(np.linalg.norm(high - low))
        camera.data.ortho_scale, camera.data.clip_end = 1.06 * float((high - low)[:2].max()), 10 * size
        camera.location = Vector(facing @ ((low + high) / 2)) + way * 3 * size
        row = []
        for f in chosen:
            scene.frame_set(first + f)
            scene.render.filepath = str(shot)
            bpy.ops.render.render(write_still=True)
            image = bpy.data.images.load(str(shot))
            row.append(np.array(image.pixels[:], np.float32).reshape(TILE, TILE, 4))
            bpy.data.images.remove(image)
        rows.append(np.concatenate(row + [np.ones_like(row[0])] * (MOMENTS - len(row)), 1))
        track.mute = True
    shot.unlink()
    sheet = np.concatenate(rows[::-1])
    image = bpy.data.images.new('sheet', sheet.shape[1], sheet.shape[0])
    image.pixels.foreach_set(sheet.ravel())
    image.filepath_raw = str(out)
    image.file_format = 'PNG'
    image.save()
    out.with_suffix('.json').write_text(json.dumps(travel))

if __name__ == '__main__':
    source, out = sys.argv[sys.argv.index('--') + 1:]
    main(source, Path(out).resolve())
