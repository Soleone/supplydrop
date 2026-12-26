"""Four sides of any GLB with the same camera and light, or with "wire" its triangles.
blender -b --factory-startup -P compare.py -- in.glb out.png [wire]"""
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stage

source, out, *wire = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)
for o in bpy.context.scene.objects:
    if o.type == "ARMATURE":
        o.data.pose_position = "REST"
shown = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.name != "Icosphere"]
if wire:
    clay, line = bpy.data.materials.new("Clay"), bpy.data.materials.new("Line")
    line.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.01, .01, .01, 1)
    low, high = stage.bounds(shown)
    for o in shown:
        o.data.materials.clear()
        o.data.materials.append(clay)
        o.data.materials.append(line)
        lines = o.modifiers.new("Lines", "WIREFRAME")
        lines.use_replace, lines.material_offset, lines.thickness = False, 1, float(max(high - low)) * .0015
stage.light(512, 16)
stage.four_sides(shown, out)
