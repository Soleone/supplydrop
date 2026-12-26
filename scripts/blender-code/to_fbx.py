"""Turns an asset.glb into the FBX files unreal/import_generated.py takes: one per part, with its origin where it was
and convex collision, or one with the skeleton and clips.

blender -b --factory-startup --python-exit-code 1 -P to_fbx.py -- asset.glb <out folder> [plain]
plain leaves skeleton and clips out, for mesh/rig.py. Prints where each part stands, in meters."""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "mesh"))
import collision

source, out, *plain = sys.argv[sys.argv.index("--") + 1:]
out = Path(out).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 24
bpy.ops.import_scene.gltf(filepath=source)
scene = bpy.context.scene
for o in [o for o in scene.objects if o.name.startswith("Icosphere")]:
    bpy.data.objects.remove(o)
meshes = [o for o in scene.objects if o.type == "MESH"]
rig = next((o for o in scene.objects if o.type == "ARMATURE"), None)


def unreal_material(name):
    """One material whose textures carry the names the importer looks for. FBX has no slot for a packed map, so it sits in
    the one for roughness."""
    old = meshes[0].data.materials[0].node_tree.nodes
    shader = next(n for n in old if n.type == "BSDF_PRINCIPLED")

    def behind(socket):
        while socket.links:
            node = socket.links[0].from_node
            if node.type == "TEX_IMAGE":
                return node.image
            socket = next(s for s in node.inputs if s.links)
        return None

    material = bpy.data.materials.new(f"M_{name}")
    nodes, links = material.node_tree.nodes, material.node_tree.links
    new = nodes["Principled BSDF"]
    for channel, socket in (("BaseColor", "Base Color"), ("ORM", "Roughness"), ("Normal", "Normal"), ("Emissive", "Emission Color")):
        image = behind(shader.inputs[socket])
        if not image:
            continue
        image.name = f"T_{name}_{channel}"
        image.filepath_raw = str(out / f"{image.name}.png")
        image.file_format = "PNG"
        image.save()
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        target = node.outputs["Color"]
        if channel == "Normal":
            bump = nodes.new("ShaderNodeNormalMap")
            links.new(target, bump.inputs["Color"])
            target = bump.outputs["Normal"]
        links.new(target, new.inputs[socket])
    return material


def hulls(o):
    import bmesh
    o.data.calc_loop_triangles()
    points = np.array([v.co[:] for v in o.data.vertices])
    triangles = np.array([t.vertices[:] for t in o.data.loop_triangles])

    def hull(points):
        bm = bmesh.new()
        for p in points:
            bm.verts.new(p)
        bmesh.ops.convex_hull(bm, input=bm.verts, use_existing_faces=False)
        return bm
    whole = hull(points)
    made = []
    for i, bm in enumerate([hull(p) for p in collision.parts(points, triangles, whole.calc_volume())] or [whole]):
        piece = bpy.data.objects.new(f"UCX_{o.name}_{i:02}", bpy.data.meshes.new("hull"))
        bm.to_mesh(piece.data)
        scene.collection.objects.link(piece)
        made.append(piece)
    return made


def save(objects, name, **more):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.ops.export_scene.fbx(filepath=str(out / f"{name}.fbx"), use_selection=True, apply_scale_options="FBX_SCALE_UNITS", axis_forward="-Y",
                             axis_up="Z", mesh_smooth_type="FACE", path_mode="COPY", embed_textures=True, add_leaf_bones=False, **more)


name = Path(source).resolve().parent.name.replace("-", "_") if Path(source).stem == "asset" else Path(source).stem
material = unreal_material(name)
for o in meshes:
    o.data.materials.clear()
    o.data.materials.append(material)
parts = []
if rig and not plain:
    # Clips on muted tracks would stay out of the file.
    rig.animation_data.action = None
    for track in rig.animation_data.nla_tracks:
        track.mute = False
        track.strips[0].name = track.name
    save([rig, *meshes], name, bake_anim=True, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=True, bake_anim_simplify_factor=0)
elif rig:
    body = meshes[0]
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    place = body.matrix_world.copy()
    body.modifiers.clear()
    body.vertex_groups.clear()
    body.parent = None
    body.data.transform(place)
    body.matrix_world = Matrix()
    # rig.py drops the last part of the name.
    save([body], f"{name}_0", bake_anim=False)
else:
    for o in meshes:
        o.animation_data_clear()
        place = o.matrix_world.copy()
        o.parent = None
        # The origin is the hinge, so turning and scale go into the mesh and only the place stays outside.
        o.data.transform(Matrix.Translation(-place.translation) @ place)
        o.matrix_world = Matrix()
        pieces = hulls(o)
        save([o, *pieces], o.name, bake_anim=False)
        parts.append(dict(name=o.name, at=[round(x, 4) for x in place.translation], collision=len(pieces)))
        for piece in pieces:
            bpy.data.objects.remove(piece)
print("PARTS " + json.dumps(parts))
