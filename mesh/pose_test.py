"""Puts a rigged character through what attacks ask of it, and shows and measures what its skin does.

usage: blender -b --python pose_test.py -- rigged.fbx out_dir name
Writes <out_dir>/<name>-poses.png and <name>-poses.json. The picture has a row with guard and punch and one with both arms up
and a lunge, each from the front and from its left, a row with both fists, each from the palm and from the back, and a row
with its head from the front and from its left and the backs of both open hands.
"""
import json, math, sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

source, out, name = sys.argv[sys.argv.index("--") + 1:]
out = Path(out)
TILE = 512
# Where limbs point, in a world where the character looks along -Y and its left is +X. The right arm mirrors a left one.
GUARD = {"upperarm": (.35, -.45, -.8), "lowerarm": (-.25, -.6, .75)}
POSES = {
    "guard": {"l": GUARD, "r": GUARD},
    "punch": {"l": {"upperarm": (.1, -1, 0), "lowerarm": (-.1, -1, 0)}, "r": GUARD},
    "overhead": {side: {"clavicle": (.85, 0, .5), "upperarm": (.4, -.15, .9), "lowerarm": (-.1, -.3, .95)} for side in "lr"},
    "lunge": {"l": {"upperarm": (.25, .3, -.9), "lowerarm": (.1, -.1, -1), "thigh": (.15, -.8, -.6), "calf": (.05, .1, -1)},
              "r": {"upperarm": (.25, -.3, -.9), "lowerarm": (.1, -.5, -.85), "thigh": (.15, .5, -.85), "calf": (.05, .8, -.6)}},
}
NEXT = {"clavicle": "upperarm", "upperarm": "lowerarm", "lowerarm": "hand", "thigh": "calf", "calf": "foot"}
FINGERS = ("index", "middle", "ring", "pinky")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=source)
scene = bpy.context.scene
armature = next(o for o in scene.objects if o.type == "ARMATURE")
skins = [o for o in scene.objects if o.type == "MESH" and o.find_armature()]
world = armature.matrix_world.copy()
bones = armature.pose.bones


def head(bone):
    return world @ bones[bone].head


def turn(bone, rotation):
    pivot = head(bone)
    bones[bone].matrix = world.inverted() @ Matrix.Translation(pivot) @ rotation.to_matrix().to_4x4() @ Matrix.Translation(-pivot) @ world @ bones[bone].matrix
    bpy.context.view_layer.update()


def palm(side):
    """The way the fingers point, the way from the index finger to the little one and the way the palm faces."""
    forward = (head(f"middle_01_{side}") - head(f"hand_{side}")).normalized()
    across = head(f"pinky_01_{side}") - head(f"index_01_{side}")
    across = (across - across.project(forward)).normalized()
    return forward, across, across.cross(forward) * (1 if side == "l" else -1)


def close_fist(side):
    forward, _, inward = palm(side)
    # Generated hands are spread. In a fist the fingers lie side by side, so each joint has its own direction to take.
    for finger in FINGERS:
        joints = [f"{finger}_0{joint}_{side}" for joint in (1, 2, 3)]
        for bone, tip, bent in zip(joints, joints[1:], (80, 165)):
            way = forward * math.cos(math.radians(bent)) + inward * math.sin(math.radians(bent))
            turn(bone, (head(tip) - head(bone)).rotation_difference(way))
        turn(joints[2], Quaternion(forward.cross(inward), math.radians(50)))
    # The thumb lies across them, over the middle one.
    knuckle, joint = head(f"middle_01_{side}"), head(f"middle_02_{side}")
    target = joint + (joint - knuckle) * .4
    for part in (1, 2):
        bone, tip = f"thumb_0{part}_{side}", f"thumb_0{part + 1}_{side}"
        turn(bone, (head(tip) - head(bone)).rotation_difference(target - head(bone)))


def take(pose):
    for bone in bones:
        bone.matrix_basis = Matrix()
    bpy.context.view_layer.update()
    for side, mirror in (("l", 1), ("r", -1)):
        for bone, (x, y, z) in pose[side].items():
            turn(f"{bone}_{side}", (head(f"{NEXT[bone]}_{side}") - head(f"{bone}_{side}")).rotation_difference(Vector((x * mirror, y, z))))
        close_fist(side)


def skin_points():
    graph = bpy.context.evaluated_depsgraph_get()
    return np.concatenate([np.array([(o.matrix_world @ v.co)[:] for v in o.evaluated_get(graph).data.vertices]) for o in skins])


rest = skin_points()
low, high = rest.min(0), rest.max(0)
height = float(high[2] - low[2])
first = np.cumsum([0] + [len(o.data.vertices) for o in skins])
a, b = np.concatenate([np.array([e.vertices[:] for e in o.data.edges]) + start for o, start in zip(skins, first)]).T
lengths = np.linalg.norm(rest[a] - rest[b], axis=1)


def following(bone):
    """Which points follow this bone or those after it."""
    names = {bone} | {after.name for after in bones[bone].children_recursive}
    return np.array([sum(g.weight for g in v.groups if o.vertex_groups[g.group].name in names) > .5 for o in skins for v in o.data.vertices])


def span(points, side):
    """How far the hand reaches from its wrist. A few stray points don't count."""
    return float(np.percentile(np.linalg.norm(points[hands[side]] - np.array(head(f"hand_{side}")[:]), axis=1), 98))


hands = {side: following(f"hand_{side}") for side in "lr"}
for side in "lr":
    arm = following(f"lowerarm_{side}")
    for o, start in zip(skins, first):
        group = o.vertex_groups.new(name=f"only_{side}")
        group.add([v.index for v in o.data.vertices if arm[start + v.index]], 1, "REPLACE")
        mask = o.modifiers.new(group.name, "MASK")
        mask.vertex_group, mask.show_viewport, mask.show_render = group.name, False, False
open_span = {side: span(rest, side) for side in "lr"}

scene.render.engine = "CYCLES"
scene.cycles.samples = 12
scene.render.resolution_x = scene.render.resolution_y = TILE
scene.world = bpy.data.worlds.new("grey")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.6, .6, .62, 1)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3
sun.rotation_euler = (math.radians(50), 0, math.radians(25))
scene.collection.objects.link(sun)
camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.data.type = "ORTHO"
camera.data.clip_end = height * 20
scene.collection.objects.link(camera)
scene.camera = camera
shot = out / f"_{name}-pose.png"


def picture(at, way, width, side=None):
    """Seen from that way, as rows of pixels from the bottom up. With a side, only that hand and its forearm are there."""
    for o in skins:
        for other in "lr":
            o.modifiers[f"only_{other}"].show_render = other == side
    way = Vector(way).normalized()
    camera.location = at + way * height * 5
    camera.rotation_euler = way.to_track_quat("Z", "Y").to_euler()
    camera.data.ortho_scale = width
    scene.render.filepath = str(shot)
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(str(shot))
    pixels = np.array(image.pixels[:]).reshape(TILE, TILE, 4)
    bpy.data.images.remove(image)
    shot.unlink()
    return pixels


bodies, fists, growth, closed = [], [], np.zeros_like(lengths), {}
middle = Vector(((low + high) / 2)[:])
neck = head("neck_01")
above = rest[rest[:, 2] > neck.z + .3 * (high[2] - neck.z)]
face = Vector((*((above.min(0) + above.max(0)) / 2)[:2], (neck.z + high[2]) / 2))
still = [picture(face, way, (high[2] - neck.z) * 1.6) for way in ((0, -1, 0), (1, -.3, 0))]
for side in "lr":
    still.append(picture(Vector(rest[hands[side]].mean(0)[:]), -palm(side)[2], open_span[side] * 1.9, side))
for title, pose in POSES.items():
    take(pose)
    points = skin_points()
    growth = np.maximum(growth, np.linalg.norm(points[a] - points[b], axis=1) - lengths)
    up = Vector((0, 0, height * .12 if title == "overhead" else 0))
    bodies += [picture(middle + up, (0, -1, .1), height * 1.35), picture(middle + up, (1, -.25, .1), height * 1.35)]
    if title == "guard":
        for side in "lr":
            closed[side] = round(span(points, side) / open_span[side], 2)
            _, _, inward = palm(side)
            at = Vector(points[hands[side]].mean(0)[:])
            fists += [picture(at, way, open_span[side] * 1.9, side) for way in (inward, -inward)]
tiles = bodies + fists + still
rows = [np.concatenate(tiles[i:i + 4], 1) for i in range(0, 16, 4)]
sheet = bpy.data.images.new("sheet", TILE * 4, TILE * 4)
sheet.pixels = np.concatenate(rows[::-1]).ravel()
sheet.filepath_raw = str(out / f"{name}-poses.png")
sheet.file_format = "PNG"
sheet.save()

# As on a body as tall as the mannequin, so that one limit fits a goblin and a giant.
growth *= 1800 / height
facts = {"fist": closed, "max_stretch_mm": round(float(growth.max()), 1), "stretched_edges": int((growth > 20).sum())}
(out / f"{name}-poses.json").write_text(json.dumps(facts))
print(json.dumps(facts))
