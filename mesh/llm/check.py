"""Runs a build.py that makes an asset from nothing, measures it and takes its picture. A clips.py beside it runs right after
it, with its variables, and may only add or change clips. Then only those clips are shown and measured. With a creature.glb, build.py
only loads that finished creature.

blender -b --factory-startup --python-exit-code 1 -P check.py -- <folder> [sides | clips | close X Y Z SIZE YAW PITCH | final | bones]
sides, clips and close show the scene as built. final bakes one texture set, writes asset.glb and shows that file. bones lists the
skeleton in bones.txt."""
import hashlib
import json
import re
import sys
from pathlib import Path

import bpy
import numpy as np
import xatlas  # not bundled with Blender: setup installs it into Blender's Python
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stage

folder, mode, *numbers = sys.argv[sys.argv.index("--") + 1:] + ["sides"] * (len(sys.argv) - sys.argv.index("--") == 2)
folder = Path(folder).absolute()  # the exporter takes a bare "." for the root of the drive
TEXTURE = 2048
HIGH = "_high"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 24
names = {"__name__": "__main__"}


def execute(name):
    file = folder / name
    names["__file__"] = str(file)
    exec(compile(file.read_text(encoding="utf-8"), str(file), "exec"), names)
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


def looks():
    """What every object looks like at rest, to see that clips.py changed nothing about it."""
    found = {}
    for o in bpy.context.scene.objects:
        mark = hashlib.sha256(repr([(m.type, m.name) for m in o.modifiers] + [o.rotation_mode]).encode())
        if o.type == "ARMATURE":
            # The other clips are keyed for the rotation modes and constraints that were there.
            mark.update(repr([(b.name, b.rotation_mode, [(c.type, c.name) for c in b.constraints]) for b in o.pose.bones]).encode())
            mark.update(repr([(b.name, [round(x, 5) for row in b.matrix_local for x in row], round(b.length, 5)) for b in o.data.bones]).encode())
        if o.type == "MESH":
            points = np.empty(len(o.data.vertices) * 3, np.float32)
            o.data.vertices.foreach_get("co", points)
            corners = np.empty(len(o.data.loops), np.int32)
            o.data.loops.foreach_get("vertex_index", corners)
            mark.update(points.tobytes() + corners.tobytes())
            if not o.name.endswith(HIGH):
                mark.update(repr([[(g.group, round(g.weight, 4)) for g in v.groups] for v in o.data.vertices]).encode())
            for m in o.data.materials:
                nodes = m.node_tree.nodes if m else []
                mark.update(repr([(n.name, [tuple(v) if hasattr(v, "__len__") else v for v in (getattr(i, "default_value", None) for i in n.inputs)]) for n in nodes]).encode())
        found[o.name] = mark.hexdigest()
    return found


def keys(action):
    """What a clip does, to see which ones clips.py added or changed."""
    curves = [c for layer in action.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]
    return sorted((c.data_path, c.array_index, tuple(tuple(k.co) for k in c.keyframe_points)) for c in curves)


execute("build.py")
scene = bpy.context.scene
meshes = [o for o in scene.objects if o.type == "MESH"]
detailed = {o.name.removesuffix(HIGH): o for o in meshes if o.name.endswith(HIGH)}
low = [o for o in meshes if not o.name.endswith(HIGH)]
if not low:
    raise ValueError("build.py left no mesh objects in the scene")
if lost := set(detailed) - {o.name for o in low}:
    raise ValueError(f"No game mesh for the detailed {sorted(lost)}")
rigs = [o for o in scene.objects if o.type == "ARMATURE"]
if len(rigs) > 1:
    raise ValueError("More than one armature")
rig = rigs[0] if rigs else None


finished = (folder / "creature.glb").is_file()
placed = {o: o.matrix_basis.copy() for o in scene.objects}
if mode == "bones":
    (folder / "bones.txt").write_text("name < parent: head -> tail at rest, in meters\n" + "".join(
        f"{b.name} < {b.parent.name if b.parent else '-'}: {[round(x, 3) for x in b.head_local]} -> {[round(x, 3) for x in b.tail_local]}\n" for b in rig.data.bones))
    sys.exit()
old_clips = {}
if (folder / "clips.py").is_file():
    before = looks()
    old_clips = {a.name: keys(a) for a in bpy.data.actions}
    execute("clips.py")
    if changed := sorted(name for name, mark in {**before, **looks()}.items() if before.get(name) != mark or name not in scene.objects):
        raise ValueError(f"clips.py may only add or change clips, but it also changed {changed}")


def world_points(o):
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    co = np.empty(len(e.data.vertices) * 3, np.float32)
    e.data.vertices.foreach_get("co", co)
    m = np.array(e.matrix_world)
    return co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def play(action):
    """Every object the clip was made for plays it, the others rest."""
    for o in scene.objects:
        if not o.animation_data:
            continue
        o.animation_data.action = None
        slots = [s for s in action.slots if s.identifier == f"OB{o.name}"]
        if slots:
            o.animation_data.action = action
            o.animation_data.action_slot = slots[0]


def lay_out_clips():
    """The exporter leaves out clips of plain objects, such as a lid, unless they lie on a track. Viewers
    play the first one. A clip that started later than 0 would stand still until then, in every round of a loop."""
    for action in sorted(actions, key=lambda a: a.name != "Idle"):
        play(action)
        for o in [o for o in scene.objects if o.animation_data and o.animation_data.action]:
            slot, o.animation_data.action = o.animation_data.action_slot, None
            track = o.animation_data.nla_tracks.new()
            track.name = action.name
            strip = track.strips.new(action.name, 0, action)
            strip.action_slot = slot
            track.mute = True


def moving_parts():
    """Which plain objects the clips move, such as a lid, and how: where each is in every frame, from where it rests."""
    named = {s.identifier[2:] for a in actions for s in a.slots if s.identifier.startswith("OB")}
    movers = [o for o in scene.objects if o.name in named]
    rest()
    stands = {o: o.matrix_world.copy() for o in movers}
    clips = {}
    for action in actions:
        rest()
        play(action)
        first, last = map(int, action.frame_range)
        clips[action.name] = first, []
        for frame in range(first, last + 1):
            scene.frame_set(frame)
            clips[action.name][1].append({o.name: o.matrix_world @ stands[o].inverted_safe() for o in movers})
    rest()
    return {o.name: m.translation.copy() for o, m in stands.items()}, clips


def mover(o, joints):
    while o and o.name not in joints:
        o = o.parent
    return o.name if o else "root"


def one_mesh(joints):
    """Everything as one mesh with its origin at the center of the scene. Where parts move, each follows its own bone."""
    follows = {o: mover(o, joints) for o in low}
    for o, place in {o: o.matrix_world.copy() for o in low}.items():
        o.parent = None
        o.data.transform(place)
        if place.determinant() < 0:
            o.data.flip_normals()
        o.matrix_world = Matrix()
        if joints:
            o.vertex_groups.clear()
            o.vertex_groups.new(name=follows[o]).add(range(len(o.data.vertices)), 1, "REPLACE")
    for o in [o for o in scene.objects if o not in low]:
        bpy.data.objects.remove(o)
    join(low)


def join(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()


def hinge_rig(joints, clips):
    """The skeleton for parts that move, so that a chest and its lid are one asset with clips, as a game wants it."""
    body = bpy.context.view_layer.objects.active
    made = bpy.data.objects.new("Rig", bpy.data.armatures.new("Rig"))
    scene.collection.objects.link(made)
    bpy.context.view_layer.objects.active = made
    bpy.ops.object.mode_set(mode="EDIT")
    root = made.data.edit_bones.new("root")
    root.tail = 0, .1, 0
    for name, at in joints.items():
        bone = made.data.edit_bones.new(name)
        bone.head, bone.tail, bone.parent = at, at + Vector((0, .1, 0)), root
    bpy.ops.object.mode_set(mode="OBJECT")
    body.parent = made
    body.modifiers.new("Armature", "ARMATURE").object = made
    for old in actions:
        bpy.data.actions.remove(old)
    fresh = []
    for name, (first, frames) in clips.items():
        action = bpy.data.actions.new(name)
        fresh.append(action)
        made.animation_data_create().action = action
        for frame, places in enumerate(frames, first):
            for bone, place in places.items():
                posed = made.pose.bones[bone]
                at = Matrix.Translation(joints[bone])
                before = posed.rotation_quaternion.copy()
                posed.matrix_basis = at.inverted() @ place @ at
                turn = posed.rotation_quaternion.copy()
                turn.make_compatible(before)
                posed.rotation_quaternion = turn
                for channel in ("location", "rotation_quaternion", "scale"):
                    posed.keyframe_insert(channel, frame=frame)
    return made, fresh


def rest():
    for o in scene.objects:
        if o.animation_data:
            o.animation_data.action = None
    if rig:
        for bone in rig.pose.bones:
            bone.matrix_basis.identity()
    for o, basis in placed.items():
        o.matrix_basis = basis
    bpy.context.view_layer.update()


def facts():
    rows = []
    unweighted_verts = 0
    over4_verts = 0
    used_bones = set()
    for o in low:
        e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
        mesh = e.data
        mesh.calc_loop_triangles()
        uses = np.zeros(len(mesh.edges), int)
        edge = np.empty(len(mesh.loops), int)
        mesh.loops.foreach_get("edge_index", edge)
        np.add.at(uses, edge, 1)
        row = dict(name=o.name, triangles=len(mesh.loop_triangles), open_edges=int((uses == 1).sum()), bad_edges=int((uses > 2).sum()))
        if rig and any(m.type == "ARMATURE" for m in o.modifiers):
            vnames = [vg.name for vg in o.vertex_groups]
            unweighted = 0
            over4 = 0
            for v in mesh.vertices:
                gs = [g for g in v.groups if g.weight > 0.01]
                if not gs:
                    unweighted += 1
                else:
                    if len(gs) > 4:
                        over4 += 1
                    for g in gs:
                        if g.group < len(vnames):
                            used_bones.add(vnames[g.group])
            row["unweighted"] = unweighted
            row["over4"] = over4
            unweighted_verts += unweighted
            over4_verts += over4
        elif rig and o.parent == rig and o.parent_type == "BONE" and o.parent_bone:
            used_bones.add(o.parent_bone)
        rows.append(row)
    lowest, highest = stage.bounds(low)
    out = dict(triangles=sum(r["triangles"] for r in rows), size_m=(highest - lowest).round(3).tolist(),
               lowest_z=round(float(lowest[2]), 4), parts=rows if len(rows) <= 40 else f"{len(rows)} objects")
    if rig:
        out["unweighted_verts"] = unweighted_verts
        out["over4_verts"] = over4_verts
        out["dead_bones"] = [b.name for b in rig.data.bones if b.name not in used_bones and b.name.lower() != "root"]
    return out


def _paired_part_groups():
    """Distinct mesh objects or L/R paired bone vertex sets to check for animation-induced overlap."""
    if len(low) > 1:
        return [(o.name, o, None) for o in low]
    if not rig or not low:
        return []
    o = low[0]
    vnames = [vg.name for vg in o.vertex_groups]
    by_bone = {}
    for vi, v in enumerate(o.data.vertices):
        gs = [(g.weight, g.group) for g in v.groups if g.weight > 0.5]
        if gs:
            _, gi = max(gs)
            if gi < len(vnames):
                by_bone.setdefault(vnames[gi], set()).add(vi)
    # Pair left/right rigid parts (wings, elytra, claws, mandibles) so crossing/overlapping shells are caught.
    pairs = []
    seen = set()
    for name in sorted(by_bone):
        for a, b in (("_L", "_R"), (".L", ".R"), ("Left", "Right"), ("left", "right")):
            if name.endswith(a) or name.startswith(a):
                other = (name[:-len(a)] + b) if name.endswith(a) else (b + name[len(a):])
                if other in by_bone and (name, other) not in seen:
                    seen.add((name, other))
                    pairs.append(((name, o, by_bone[name]), (other, o, by_bone[other])))
                    break
    return pairs


def _bvh_for(o, verts_filter):
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = e.data
    mesh.calc_loop_triangles()
    pts = world_points(o)
    if verts_filter is None:
        tris = [tuple(t.vertices) for t in mesh.loop_triangles]
    else:
        tris = [tuple(t.vertices) for t in mesh.loop_triangles if all(v in verts_filter for v in t.vertices)]
    if not tris:
        return None
    return BVHTree.FromPolygons([tuple(p) for p in pts], tris)


def clip_facts(action):
    """Every-frame edge stretch, floor clearance, loop closure, and newly introduced part overlaps."""
    rest()
    pairs = [np.array([tuple(e.vertices) for e in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.edges]) for o in low]
    lengths = lambda: np.concatenate([np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1) for p, e in zip(map(world_points, low), pairs) if len(e)])
    before = lengths()
    valid = before > 1e-4

    # Check which part pairs are separated at rest so only new animation collisions flag as overlaps.
    groups = _paired_part_groups()
    if groups and len(groups[0]) == 3:
        candidate_pairs = [(groups[i], groups[j]) for i in range(len(groups)) for j in range(i + 1, len(groups))]
    else:
        candidate_pairs = groups
    separated = []
    for pa, pb in candidate_pairs[:24]:
        ta, tb = _bvh_for(pa[1], pa[2]), _bvh_for(pb[1], pb[2])
        if ta and tb and not ta.overlap(tb):
            separated.append((pa, pb))

    play(action)
    first, last = map(int, action.frame_range)
    worst_share, max_stretch, lowest = 0.0, 1.0, 9.0
    start_pts, end_pts = None, None
    overlap_frames = set(np.linspace(first, last, min(8, max(1, last - first + 1))).astype(int).tolist())
    overlaps = set()

    for frame in range(first, last + 1):
        scene.frame_set(frame)
        pts_list = [world_points(o) for o in low]
        now = np.concatenate([np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1) for p, e in zip(pts_list, pairs) if len(e)])
        if valid.any():
            ratios = now[valid] / before[valid]
            worst_share = max(worst_share, float((ratios > 1.5).mean()))
            max_stretch = max(max_stretch, float(ratios.max()))
        lowest = min(lowest, min(float(p[:, 2].min()) for p in pts_list))
        if frame == first:
            start_pts = np.concatenate(pts_list)
        if frame == last:
            end_pts = np.concatenate(pts_list)
        if separated and frame in overlap_frames:
            for pa, pb in separated:
                label = f"{pa[0]}<>{pb[0]}"
                if label in overlaps:
                    continue
                ta, tb = _bvh_for(pa[1], pa[2]), _bvh_for(pb[1], pb[2])
                if ta and tb and ta.overlap(tb):
                    overlaps.add(label)

    loop_err = float(np.linalg.norm(end_pts - start_pts, axis=1).max()) if (start_pts is not None and end_pts is not None and len(start_pts) == len(end_pts)) else 0.0
    out = dict(frames=[first, last], stretched_percent=round(worst_share * 100, 2), max_stretch=round(max_stretch, 3),
               lowest_z=round(lowest, 3), loop_err_m=round(loop_err, 4))
    if overlaps:
        out["overlaps"] = sorted(overlaps)
    return out


def ground_speed(action):
    """How fast the game has to move the creature in a clip that loops in place, so that its feet stay where they stand: as
    fast as what touches the floor slides back. 0 for any other clip."""
    rest()
    play(action)
    first, last = map(int, action.frame_range)

    def points(frame):
        scene.frame_set(frame)
        return np.concatenate([world_points(o) for o in low])
    before = start = points(first)
    floor = .01 * float(np.ptp(start[:, 2]))
    if last == first or np.abs(points(last) - start).max() > floor:
        return 0
    slides = []
    for frame in range(first + 1, last + 1):
        now = points(frame)
        stands = (now[:, 2] < floor) & (before[:, 2] < floor)
        slides.append((now - before)[stands, 1])
        before = now
    slides = np.concatenate(slides)
    speed = float(np.median(slides)) * scene.render.fps if len(slides) else 0
    return round(speed, 3) if speed > .02 else 0


def paint_through_emission(material, sockets):
    """Shows inputs of the material's Principled node as plain light, so a bake catches exactly those: one as it is, or
    roughness and metal together as green and blue."""
    tree = material.node_tree
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
    shader = output.inputs["Surface"].links[0].from_node
    if shader.type != "BSDF_PRINCIPLED":
        raise ValueError(f"{material.name}: Surface must come straight from one Principled BSDF")
    emission = tree.nodes.new("ShaderNodeEmission")
    added = [emission]
    targets = [emission.inputs["Color"]]
    if len(sockets) == 2:
        both = tree.nodes.new("ShaderNodeCombineColor")
        added.append(both)
        both.inputs["Red"].default_value = 1
        tree.links.new(both.outputs[0], emission.inputs["Color"])
        targets = [both.inputs["Green"], both.inputs["Blue"]]
    for name, target in zip(sockets, targets):
        source = shader.inputs[name]
        if source.links:
            tree.links.new(source.links[0].from_socket, target)
        else:
            target.default_value = source.default_value
    tree.links.new(emission.outputs[0], output.inputs["Surface"])

    def back():
        tree.links.new(shader.outputs[0], output.inputs["Surface"])
        for node in added:
            tree.nodes.remove(node)
    return back


def unwrap():
    """One layout for all parts. Blender's smart_project can lay two sides of a fold on the same spot; xatlas doesn't."""
    atlas = xatlas.Atlas()
    for o in low:
        points = np.empty(len(o.data.vertices) * 3, np.float32)
        o.data.vertices.foreach_get("co", points)
        m = np.array(o.matrix_world, np.float32)
        faces = np.empty(len(o.data.polygons) * 3, np.int32)
        o.data.polygons.foreach_get("vertices", faces)
        atlas.add_mesh(np.ascontiguousarray(points.reshape(-1, 3) @ m[:3, :3].T), faces.reshape(-1, 3))
    pack = xatlas.PackOptions()
    pack.resolution, pack.padding = TEXTURE, 4
    atlas.generate(pack_options=pack)
    if atlas.atlas_count != 1:
        raise ValueError(f"The parts need {atlas.atlas_count} textures")
    for i, o in enumerate(low):
        _, indices, uvs = atlas[i]
        while o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name="UVMap").data.foreach_set("uv", uvs[indices.reshape(-1)].reshape(-1))


def gap(o, twin):
    """How far apart the detailed twin and the game mesh lie nearly everywhere: from the game mesh to the twin, and out to the hairs
    and rivets right above it, since a ray must not start inside one. What the twin has inside or
    beyond an edge of the game mesh doesn't count."""
    graph = bpy.context.evaluated_depsgraph_get()

    def nearest(points, other):
        tree, inside = BVHTree.FromObject(other, graph), other.matrix_world.inverted()
        for point in points[::max(1, len(points) // 20000)]:
            point = inside @ Vector(point)
            place, normal, _, distance = tree.find_nearest(point)
            yield distance, (point - place).dot(normal) > .9 * distance
    near = [distance for distance, _ in nearest(world_points(o), twin)]
    out = [distance for distance, above in nearest(world_points(twin), o) if above]
    return float(max(np.percentile(near, 98), np.percentile(out or [0], 99)))


def spread(image, steps=8):
    """Continues the baked parts into the empty space around them, so that no seam shows. Blender's own margin
    would paint over the parts baked before."""
    pixels = stage.pixels_of(image)
    filled = pixels[..., 3] > .5
    for _ in range(steps):
        for axis, step in ((0, 1), (0, -1), (1, 1), (1, -1)):
            fresh = np.roll(filled, step, axis) & ~filled
            pixels[fresh] = np.roll(pixels, step, axis)[fresh]
            filled |= fresh
    pixels[~filled] = pixels[filled].mean(0)
    pixels[..., 3] = 1
    image.pixels.foreach_set(pixels.ravel())


def stands_alone(material):
    """Whether a material looks the same once its object is joined with others, given the place on the object it came from."""
    for n in material.node_tree.nodes:
        if n.type in ("AMBIENT_OCCLUSION", "BEVEL", "OBJECT_INFO", "VECT_TRANSFORM", "GROUP"):
            return False
        if n.type == "TEX_COORD" and (n.object or any(o.links for o in n.outputs if o.name != "Object")):
            return False
        # Without a vector a texture follows the bounding box.
        if n.type.startswith("TEX_") and "Vector" in n.inputs and n.inputs["Vector"].enabled and not n.inputs["Vector"].links:
            return False
    return True


def joined_copy(parts):
    """The parts as one object to bake, since every bake takes a second or more, however small the part."""
    copies = []
    for o in parts:
        copy = o.copy()
        copy.data = o.data.copy()
        copy.modifiers.clear()
        scene.collection.objects.link(copy)
        points = np.empty(len(copy.data.vertices) * 3, np.float32)
        copy.data.vertices.foreach_get("co", points)
        copy.data.attributes.new("place", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", points)
        copies.append(copy)
    bpy.context.view_layer.update()
    join(copies)
    one = copies[0]
    for slot in one.material_slots:
        slot.material = slot.material.copy()
        tree = slot.material.node_tree
        for link in [link for link in tree.links if link.from_node.type == "TEX_COORD"]:
            place = tree.nodes.new("ShaderNodeAttribute")
            place.attribute_name = "place"
            tree.links.new(place.outputs["Vector"], link.to_socket)
    return one


def bake():
    """One texture set for everything, from the procedural materials and the detailed meshes."""
    graph = bpy.context.evaluated_depsgraph_get()
    for o in low:
        poses = [m for m in o.modifiers if m.type == "ARMATURE"]
        for m in poses:
            m.show_viewport = False
        # xatlas takes triangles. Splitting the faces any later would lose the shading of bevels.
        o.modifiers.new("Triangles", "TRIANGULATE").keep_custom_normals = True
    graph.update()
    solid = {o: bpy.data.meshes.new_from_object(o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph) for o in low}
    for o, mesh in solid.items():
        for m in [m for m in o.modifiers if m.type != "ARMATURE"]:
            o.modifiers.remove(m)
        o.data = mesh
        for m in o.modifiers:
            m.show_viewport = True
        if not mesh.materials:
            raise ValueError(f"{o.name} has no material")
    unwrap()

    channels = {"BaseColor": ["Base Color"], "ORM": ["Roughness", "Metallic"], "Emission": ["Emission Color"], "Normal": None}
    images = {name: bpy.data.images.new(name, TEXTURE, TEXTURE, alpha=True) for name in channels}
    for name in ("ORM", "Normal"):
        images[name].colorspace_settings.name = "Non-Color"
    for image in images.values():
        image.generated_color = (0, 0, 0, 0)
    # A mesh with a detailed twin takes everything from the twin, so its own material only holds the target.
    for o in low:
        if o.name in detailed:
            o.data.materials.clear()
            o.data.materials.append(bpy.data.materials.new(f"{o.name}_target"))
    simple = [o for o in low if o.name not in detailed and o.matrix_world.determinant() > 0 and all(map(stands_alone, o.data.materials))]
    together = joined_copy(simple) if len(simple) > 1 else None
    baked_parts = [together, *(o for o in low if o not in simple)] if together else low
    shown = [*meshes, together] if together else meshes
    materials = {m for o in shown for m in o.data.materials if m}
    glows = any(n.type == "BSDF_PRINCIPLED" and n.inputs["Emission Strength"].default_value > 0 for m in materials for n in m.node_tree.nodes)
    if not glows:
        bpy.data.images.remove(images.pop("Emission"))
    targets = {}
    for m in materials:
        targets[m] = m.node_tree.nodes.new("ShaderNodeTexImage")
        for n in m.node_tree.nodes:
            n.select = False
        targets[m].select = True
        m.node_tree.nodes.active = targets[m]
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.render.threads_mode, scene.render.threads = "FIXED", stage.THREADS
    far = .02 * float(np.linalg.norm(np.subtract(*stage.bounds(low))))
    # Long rays reach past thin parts into their neighbors, so they only fill what the short ones miss.
    reaches = {o: (far, min(far, max(1.2 * gap(o, detailed[o.name]), far * .05))) for o in low if o.name in detailed}
    for name, image in images.items():
        for node in targets.values():
            node.image = image
        undo = [paint_through_emission(m, channels[name]) for m in materials] if channels[name] else []
        scene.cycles.samples = 1 if channels[name] else 4
        for o in baked_parts:
            twin = detailed.get(o.name)
            # Parts lie inside each other. Only the part itself and its twin may be seen by its bake.
            for other in shown:
                other.hide_render = other not in (o, twin)
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            if twin:
                twin.hide_set(False)
                twin.select_set(True)
            bpy.context.view_layer.objects.active = o
            for reach in reaches.get(o, (0,)):
                before = stage.pixels_of(image) if twin else None
                bpy.ops.object.bake(type="EMIT" if channels[name] else "NORMAL", margin=0, use_clear=False, use_selected_to_active=bool(twin),
                                    cage_extrusion=reach, max_ray_distance=reach * 2)
                if not twin:
                    continue
                after = stage.pixels_of(image)
                missed = (after[..., 3] < .5) & (before[..., 3] > .5)
                after[missed] = before[missed]
                image.pixels.foreach_set(after.ravel())
        for back in undo:
            back()
    if together:
        bpy.data.objects.remove(together)
    for image in images.values():
        spread(image)
    baked = bpy.data.materials.new("M_Asset")
    nodes, links = baked.node_tree.nodes, baked.node_tree.links
    shader = nodes["Principled BSDF"]
    def texture(image):
        image.pack()
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        return node.outputs["Color"]
    links.new(texture(images["BaseColor"]), shader.inputs["Base Color"])
    parts = nodes.new("ShaderNodeSeparateColor")
    links.new(texture(images["ORM"]), parts.inputs[0])
    links.new(parts.outputs["Green"], shader.inputs["Roughness"])
    links.new(parts.outputs["Blue"], shader.inputs["Metallic"])
    bump = nodes.new("ShaderNodeNormalMap")
    links.new(texture(images["Normal"]), bump.inputs["Color"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    if glows:
        links.new(texture(images["Emission"]), shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 3
    for o in low:
        o.data.materials.clear()
        o.data.materials.append(baked)
        o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), int))
    for o in detailed.values():
        bpy.data.objects.remove(o)
    for o in low:
        o.hide_render = False
    return glows


actions = list(bpy.data.actions)
for action in actions:
    action.name = re.sub(r"\W+", "_", action.name)  # Unreal changes other names, and then the clip is not found
kept = [a for a in actions if old_clips.get(a.name) == keys(a)]
fresh = [a for a in actions if a not in kept]
report = facts()
report["clips"] = {a.name: clip_facts(a) | ({"metres_per_second": ground_speed(a)} if rig and mode == "final" else {}) for a in fresh}
if kept:
    report["unchanged_clips"] = [a.name for a in kept]
rest()
picture = folder / f"{mode}.png"
if mode == "final":
    joints, moves = moving_parts() if actions and not rig else ({}, {})
    if not finished:
        report["glows"] = bake()
        if rig:
            join(low)
        else:
            one_mesh(joints)
    if joints:
        rig, actions = hinge_rig(joints, moves)
        placed = {}
        rest()
    lay_out_clips()
    bpy.ops.export_scene.gltf(filepath=str(folder / "asset.glb"), export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_yup=True)
    report["glb_mb"] = round((folder / "asset.glb").stat().st_size / 1e6, 1)
    (folder / "report.json").write_text(json.dumps(report, indent=1))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / "asset.glb"))
    arrived = {t.name for o in bpy.context.scene.objects if o.animation_data for t in o.animation_data.nla_tracks}
    if missing := {*report["clips"], *report.get("unchanged_clips", [])} - arrived:
        raise ValueError(f"asset.glb lost the clips {sorted(missing)}")
    for o in bpy.context.scene.objects:
        if o.animation_data:
            o.animation_data.action = None
            for track in o.animation_data.nla_tracks:
                track.mute = True
    if armature := next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None):
        armature.data.pose_position = "REST"
    shown = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.hide_render and o.users_scene and o.name != "Icosphere"]
    stage.light(640)
    stage.four_sides(shown, picture)
else:
    # Where a detailed twin exists it is what the game mesh will look like, so show that when nothing moves.
    shown = [detailed.get(o.name, o) for o in low] if mode != "clips" else low
    for o in meshes:
        o.hide_render = o not in shown
    if mode == "sides":
        stage.light()
        stage.four_sides(shown, picture)
    elif mode == "close":
        x, y, z, size, yaw, pitch = map(float, numbers)
        stage.light(1024)
        stage.sheet([stage.shot((x, y, z), size, yaw, pitch)], 1, picture)
    elif mode == "clips":
        lowest, highest = stage.bounds(low)
        stage.light(288, 8)
        shots = []
        shown_clips = fresh or actions
        for action in shown_clips:
            play(action)
            first, last = action.frame_range
            for frame in np.linspace(first, last, 7)[:6]:
                scene.frame_set(round(frame))
                shots.append(stage.shot((lowest + highest) / 2, 1.3 * float(np.linalg.norm(highest - lowest)), 50, 15))
        stage.sheet(shots, 6, picture)
        report["rows"] = [a.name for a in shown_clips]
    else:
        raise ValueError(f"Unknown mode {mode}")
print("REPORT " + json.dumps(report))
