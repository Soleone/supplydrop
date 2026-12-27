"""A finished creature from the app's own rig: its skeleton `rig`, its mesh `body`, and its clips as actions."""
from pathlib import Path

import bpy

bpy.ops.import_scene.gltf(filepath=str(Path(__file__).with_name("creature.glb")))
for o in [o for o in bpy.data.objects if o.name.startswith("Icosphere")]:  # what the importer draws bones with
    bpy.data.objects.remove(o)
rig, = [o for o in bpy.data.objects if o.type == "ARMATURE"]
body, = [o for o in bpy.data.objects if o.type == "MESH"]
for track in list(rig.animation_data.nla_tracks):
    rig.animation_data.nla_tracks.remove(track)
rig.animation_data.action = None
for bone in rig.pose.bones:
    bone.matrix_basis.identity()
