"""Run with $MESH_MODELS/blender -b --python-exit-code 1 --python test/mesh_surface_test.py."""
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh'))
from surface_fit import refit


def fit(points, targets):
    class Source:
        def closest_point_on_mesh(self, point):
            return True, Vector(targets.get(tuple(point), point)), None, 0

    mesh = bpy.data.meshes.new('test')
    triangles = [(i, i + 1, i + 2) for i in range(0, len(points), 3)]
    mesh.from_pydata(points, [], triangles)
    refit(mesh, Source(), 1.0)
    assert len(mesh.polygons) == len(triangles) and len(mesh.vertices) == len(points)
    return [v.co.copy() for v in mesh.vertices]


# Pulling the common tip past the first triangle's base would flip it. The split stays closed.
tip = (0, .5, 0)
seam = fit([(-1, 0, 0), (1, 0, 0), tip, tip, (1, 1, 0), (-1, 1, 0)], {tip: (0, -.5, 0)})
assert seam[2] == seam[3] and seam[2].y < .5
assert seam[2].y - seam[0].y >= .25 and seam[4].y - seam[3].y >= .25

# Two disjoint triangles would cross without flipping. An unrelated face should still move one cell.
wall = [(0, -1, -1), (0, 1, -1), (0, 0, 1)]
free = [(3, 0, 0), (4, 0, 0), (3, 1, 0)]
targets = {p: (p[0], p[1], 2) for p in free}
targets[(.25, 0, 0)] = (-.125, 0, 0)
result = fit(wall + [(.25, 0, 0), (.25, 1, 0), (.25, 0, 1)] + free, targets)
assert 0 < result[3].x < .25, result[3]
assert all(p.z == 1 for p in result[-3:])

# One point that must stay put holds back its neighborhood, not the whole sheet.
size = 40
sheet = [Vector((x * .5, y * .5, 0)) for y in range(size) for x in range(size)]
targets = {tuple(p): p + Vector((0, 0, 1)) for p in sheet}
targets[(10, 10, 0)] = (10, 10, 0)
corners = [i for y in range(size - 1) for x in range(size - 1) for a in [y * size + x]
           for i in (a, a + 1, a + size, a + 1, a + size + 1, a + size)]
moved = fit([tuple(sheet[i]) for i in corners], targets)
assert sum(p.z for p in moved) / len(moved) > .2

# A paper-thin triangle that can't move settles instead of being retried forever.
sliver = [(.69, .39, .14), (1.41, .92, .45), (1.05, .655, .295)]
fit(sliver, {tuple(Vector(sliver[2])): (.5, 0, 0)})
