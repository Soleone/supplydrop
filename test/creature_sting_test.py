"""Run with $MESH_MODELS/blender -b --python-exit-code 1 --python test/creature_sting_test.py."""
from pathlib import Path
import sys
import tempfile

import bmesh
import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh/creature'))
from body import arrays
from sting import join, part


def open_edges(body):
    bm = bmesh.new()
    bm.from_mesh(body.data)
    count, volume = sum(not e.is_manifold for e in bm.edges), bm.calc_volume()
    bm.free()
    return count, volume


# A closed tube along y stands for the tail, cut at a slant between two of its rings.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=.1, depth=2, rotation=(np.pi / 2, 0, 0))
bpy.ops.object.transform_apply(rotation=True)
body = bpy.context.object
body.name = 'Creature'
bm = bmesh.new()
bm.from_mesh(body.data)
bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 1], cuts=30)
bmesh.ops.triangulate(bm, faces=bm.faces)
bm.to_mesh(body.data)
bm.free()
_, before = open_edges(body)
v, _ = arrays(body)
middle, way = np.array([0, .213, 0]), np.array([0, .96, .28])
part(body, middle, way, .1, (v - middle) @ way > 0, v)

# What stays is closed, so that the animal can be rigged like any other.
holes, stub = open_edges(body)
assert holes == 0
assert .3 * before < stub < .5 * before or .5 * before < stub < .7 * before

with tempfile.TemporaryDirectory() as folder:
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(folder) / 'mouth.blend'))
    whole, places, numbers = join(Path(folder))
    holes, after = open_edges(whole)
    assert holes == 0
    assert abs(after - before) < 1e-4 * before
    # Each vertex still knows where it was, and which of them are the animal's.
    v, _ = arrays(whole)
    assert np.abs(places - v).max() < 1e-5
    assert (numbers >= 0).any() and (numbers < 0).any()
