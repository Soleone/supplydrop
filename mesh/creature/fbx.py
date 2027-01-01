"""Writes the FBX of a creature for Unreal, with its skeleton, its clips and the maps in the way the importer looks for them."""
import bpy, numpy as np
from mathutils import Matrix
from glass import SUFFIX

def maps(material, folder):
    """FBX can't read the packed maps of a GLB, and Unreal only finds a map as a PNG named after its channel."""
    nodes, links = material.node_tree.nodes, material.node_tree.links
    bsdf = next(x for x in nodes if x.type == 'BSDF_PRINCIPLED')
    images = {x.image for x in nodes if x.type == 'TEX_IMAGE' and x.image}
    stem = next(i.name for i in images if i.name.endswith('_BaseColor')).removesuffix('_BaseColor')
    # the GLB export joins the names of the maps it packs into one image
    packed = next(i for i in images if '-T_' in i.name)
    pixels = np.empty(len(packed.pixels), np.float32)
    packed.pixels.foreach_get(pixels)
    pixels = pixels.reshape(-1, 4)
    # a GLB from before January 2027 has metal in its map and a factor of 0 for it
    metal = bsdf.inputs['Metallic'].links
    if not metal or metal[0].from_node.type == 'MATH':
        pixels[:, 2] = 0
    image = bpy.data.images.new(f'{stem}_ORM', *packed.size)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(pixels.ravel())
    node = nodes.new('ShaderNodeTexImage')
    node.image = image
    # FBX has no slot for a packed map, and only textures in a slot are embedded. The importer goes by the names.
    links.new(node.outputs['Color'], bsdf.inputs['Roughness'])
    for link in bsdf.inputs['Metallic'].links:
        links.remove(link)
    images.add(image)
    for image in images - {packed}:
        image.filepath_raw = str(folder / f'{image.name}.png')
        image.file_format = 'PNG'
        image.save()
        if image.packed_file:
            image.unpack(method='REMOVE')

def in_centimeters(body):
    """In meters, Unreal gives the skeleton a first bone scaled by 100. A ragdoll then sinks to its hips and anything
    held by a bone is 100 times too big."""
    rig = body.find_armature()
    bpy.context.scene.unit_settings.scale_length = .01
    rig.name = 'Armature'  # Unreal drops a wrapper with this name.
    for data in (rig.data, body.data):
        data.transform(Matrix.Scale(100, 4))
    for action in bpy.data.actions:
        for curve in action.layers[0].strips[0].channelbags[0].fcurves:
            if curve.data_path.endswith('.location'):
                for key in curve.keyframe_points:
                    key.co_ui.y *= 100
                curve.update()
    rig.update_tag()  # Without it the export plays the bones at their old size.

def save(file, body):
    """The clips have to lie on tracks that aren't muted. Changes the material and the size of everything."""
    for material in body.data.materials:
        if material.name.endswith(SUFFIX):
            # The importer makes its own see-through material. FBX would add the picture a second time.
            for link in list(material.node_tree.links):
                if link.to_socket.name == 'Alpha':
                    material.node_tree.links.remove(link)
    maps(body.data.materials[0], file.parent)
    in_centimeters(body)
    bpy.ops.export_scene.fbx(filepath=str(file), object_types={'ARMATURE', 'MESH'},
        axis_forward='-Y', axis_up='Z', mesh_smooth_type='FACE', path_mode='COPY',
        embed_textures=True, add_leaf_bones=False, bake_anim_use_all_actions=False, bake_anim_simplify_factor=0)
