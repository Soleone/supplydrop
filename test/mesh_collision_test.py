"""Run with $MESH_MODELS/blender -b --python-exit-code 1 --python test/mesh_collision_test.py."""
from pathlib import Path
import sys

import bmesh
from mathutils import Matrix, Vector
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh'))
import collision


def boxes(*sizes_and_places):
    bm = bmesh.new()
    for size, place in sizes_and_places:
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(place) @ Matrix.Diagonal((*size, 1)))
    bmesh.ops.triangulate(bm, faces=bm.faces)
    points = np.array([v.co[:] for v in bm.verts])
    return points, np.array([[v.index for v in f.verts] for f in bm.faces]), hull(points)


def hull(points):
    bm = bmesh.new()
    for point in points:
        bm.verts.new(point)
    bmesh.ops.convex_hull(bm, input=bm.verts)
    return bm


def reaches(bm, point):
    return all((point - f.verts[0].co).dot(f.normal) <= 1e-6 for f in bm.faces)


# A solid crate is one hull.
points, triangles, whole = boxes(((1, .6, .5), (0, 0, .25)))
assert collision.parts(points, triangles, whole.calc_volume()) == []

# A player walks through a door frame, and its posts and beam stop them where they are drawn.
points, triangles, whole = boxes(((.4, .3, 2.5), (-.7, 0, 1.25)), ((.4, .3, 2.5), (.7, 0, 1.25)), ((1.8, .3, .3), (0, 0, 2.35)))
parts = [hull(part) for part in collision.parts(points, triangles, whole.calc_volume())]
assert len(parts) >= 3
for x in np.linspace(-.4, .4, 9):
    for z in (.1, 1, 2):
        assert not any(reaches(part, Vector((x, 0, z))) for part in parts), (x, z)
for place in ((-.7, 0, .1), (.7, 0, 1.2), (0, 0, 2.35), (-.88, .14, .02), (.88, -.14, 2.48)):
    assert any(reaches(part, Vector(place)) for part in parts), place
