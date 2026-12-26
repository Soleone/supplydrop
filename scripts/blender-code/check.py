"""Runs a build.py that makes an asset from nothing, measures it and takes its picture.

blender -b --factory-startup --python-exit-code 1 -P check.py -- <folder> [sides | clips | close X Y Z SIZE YAW PITCH | final]
sides, clips and close show the scene as built. final bakes one texture set, writes asset.glb and shows that file."""
import json
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stage

folder, mode, *numbers = sys.argv[sys.argv.index("--") + 1:] + ["sides"] * (len(sys.argv) - sys.argv.index("--") == 2)
folder = Path(folder)
TEXTURE = 2048
HIGH = "_high"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 24
runpy.run_path(str(folder / "build.py"), run_name="__main__")
if bpy.context.object and bpy.context.object.mode != "OBJECT":
    bpy.ops.object.mode_set(mode="OBJECT")
bpy.context.view_layer.update()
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
    """The exporter leaves out clips of plain objects, such as a lid, unless they lie on a track."""
    for action in actions:
        play(action)
        for o in [o for o in scene.objects if o.animation_data and o.animation_data.action]:
            slot, o.animation_data.action = o.animation_data.action_slot, None
            track = o.animation_data.nla_tracks.new()
            track.name = action.name
            strip = track.strips.new(action.name, int(action.frame_range[0]), action)
            strip.action_slot = slot
            track.mute = True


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
            row["unweighted"] = sum(not any(g.weight > 0 for g in v.groups) for v in mesh.vertices)
        rows.append(row)
    lowest, highest = stage.bounds(low)
    return dict(triangles=sum(r["triangles"] for r in rows), size_m=(highest - lowest).round(3).tolist(),
                lowest_z=round(float(lowest[2]), 4), parts=rows if len(rows) <= 40 else f"{len(rows)} objects")


def clip_facts(action):
    """The lowest point and the share of edges a clip pulls to over 1.5 times their length."""
    rest()
    pairs = [np.array([tuple(e.vertices) for e in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.edges]) for o in low]
    lengths = lambda: np.concatenate([np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1) for p, e in zip(map(world_points, low), pairs) if len(e)])
    before = lengths()
    play(action)
    first, last = map(int, action.frame_range)
    worst, lowest = 0, 9
    for frame in np.linspace(first, last, min(12, last - first + 1)).astype(int):
        scene.frame_set(int(frame))
        worst = max(worst, float((lengths() > before * 1.5 + 1e-4).mean()))
        lowest = min(lowest, min(float(world_points(o)[:, 2].min()) for o in low))
    return dict(frames=[first, last], stretched_percent=round(worst * 100, 2), lowest_z=round(lowest, 3))


def paint_through_emission(material, socket):
    """Shows one input of the material's Principled node as plain light, so a bake catches exactly that."""
    tree = material.node_tree
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
    shader = output.inputs["Surface"].links[0].from_node
    if shader.type != "BSDF_PRINCIPLED":
        raise ValueError(f"{material.name}: Surface must come straight from one Principled BSDF")
    emission = tree.nodes.new("ShaderNodeEmission")
    source = shader.inputs[socket]
    if source.links:
        tree.links.new(source.links[0].from_socket, emission.inputs["Color"])
    else:
        value = source.default_value
        emission.inputs["Color"].default_value = tuple(value) if hasattr(value, "__len__") else (value, value, value, 1)
    tree.links.new(emission.outputs[0], output.inputs["Surface"])
    return lambda: (tree.links.new(shader.outputs[0], output.inputs["Surface"]), tree.nodes.remove(emission))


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


def bake():
    """One texture set for everything, from the procedural materials and the detailed meshes."""
    graph = bpy.context.evaluated_depsgraph_get()
    for o in low:
        poses = [m for m in o.modifiers if m.type == "ARMATURE"]
        for m in poses:
            m.show_viewport = False
    graph.update()
    solid = {o: bpy.data.meshes.new_from_object(o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph) for o in low}
    for o, mesh in solid.items():
        for m in [m for m in o.modifiers if m.type != "ARMATURE"]:
            o.modifiers.remove(m)
        o.data = mesh
        for m in o.modifiers:
            m.show_viewport = True
        while mesh.uv_layers:
            mesh.uv_layers.remove(mesh.uv_layers[0])
        mesh.uv_layers.new(name="UVMap")
        if not mesh.materials:
            raise ValueError(f"{o.name} has no material")
    bpy.ops.object.select_all(action="DESELECT")
    for o in low:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = low[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=.004)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=.004)
    bpy.ops.object.mode_set(mode="OBJECT")

    images = {name: bpy.data.images.new(name, TEXTURE, TEXTURE, alpha=True) for name in ("BaseColor", "Roughness", "Metallic", "Emission", "Normal")}
    for name in ("Roughness", "Metallic", "Normal"):
        images[name].colorspace_settings.name = "Non-Color"
    for image in images.values():
        image.generated_color = (0, 0, 0, 0)
    # A mesh with a detailed twin takes everything from the twin, so its own material only holds the target.
    for o in low:
        if o.name in detailed:
            o.data.materials.clear()
            o.data.materials.append(bpy.data.materials.new(f"{o.name}_target"))
    materials = {m for o in meshes for m in o.data.materials if m}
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
    reach = .02 * float(np.linalg.norm(np.subtract(*stage.bounds(low))))
    for name, image in images.items():
        for node in targets.values():
            node.image = image
        socket = {"BaseColor": "Base Color", "Roughness": "Roughness", "Metallic": "Metallic", "Emission": "Emission Color"}.get(name)
        undo = [paint_through_emission(m, socket) for m in materials] if socket else []
        scene.cycles.samples = 1 if socket else 4
        for o in low:
            twin = detailed.get(o.name)
            # Parts lie inside each other. Only the part itself and its twin may be seen by its bake.
            for other in meshes:
                other.hide_render = other not in (o, twin)
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            if twin:
                twin.hide_set(False)
                twin.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.bake(type="EMIT" if socket else "NORMAL", margin=0, use_clear=False, use_selected_to_active=bool(twin),
                                cage_extrusion=reach if twin else 0, max_ray_distance=reach * 2 if twin else 0)
        for back in undo:
            back()
    for image in images.values():
        spread(image)

    pixels = {name: stage.pixels_of(images[name]) for name in ("Roughness", "Metallic")}
    packed = np.ones_like(pixels["Roughness"])
    packed[..., 1], packed[..., 2] = pixels["Roughness"][..., 0], pixels["Metallic"][..., 0]
    orm = bpy.data.images.new("ORM", TEXTURE, TEXTURE)
    orm.colorspace_settings.name = "Non-Color"
    orm.pixels.foreach_set(packed.ravel())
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
    links.new(texture(orm), parts.inputs[0])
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
    if rig:
        # One skeletal mesh, as a game wants it.
        bpy.ops.object.select_all(action="DESELECT")
        for o in low:
            o.select_set(True)
        bpy.context.view_layer.objects.active = low[0]
        if len(low) > 1:
            bpy.ops.object.join()


placed = {o: o.matrix_basis.copy() for o in scene.objects}
actions = list(bpy.data.actions)
report = facts()
report["clips"] = {a.name: clip_facts(a) for a in actions}
rest()
picture = folder / f"{mode}.png"
if mode == "final":
    bake()
    lay_out_clips()
    bpy.ops.export_scene.gltf(filepath=str(folder / "asset.glb"), export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_yup=True)
    report["glb_mb"] = round((folder / "asset.glb").stat().st_size / 1e6, 1)
    (folder / "report.json").write_text(json.dumps(report, indent=1))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / "asset.glb"))
    arrived = {t.name for o in bpy.context.scene.objects if o.animation_data for t in o.animation_data.nla_tracks}
    if missing := set(report["clips"]) - arrived:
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
        for action in actions:
            play(action)
            first, last = action.frame_range
            for frame in np.linspace(first, last, 7)[:6]:
                scene.frame_set(round(frame))
                shots.append(stage.shot((lowest + highest) / 2, 1.3 * float(np.linalg.norm(highest - lowest)), 50, 15))
        stage.sheet(shots, 6, picture)
        report["rows"] = [a.name for a in actions]
    else:
        raise ValueError(f"Unknown mode {mode}")
print("REPORT " + json.dumps(report))
