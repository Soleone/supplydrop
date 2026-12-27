"""Convex collision shapes that follow a prop: one hull where that fits, else a few parts, so players walk through an arch
and reach into a crate."""
import coacd  # not bundled with Blender: setup installs it into Blender's Python
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

CELLS = 64  # along the longest side
ONE_HULL_FILLS = 0.7  # of its hull is solid
MOST_PARTS = 16
coacd.set_log_level("error")


def solid(points, triangles):
    """Which cells of a grid belong to the prop: those with surface in them, and those it shuts off from the outside.
    Generated meshes are open shells, which CoACD would take for thin hollow skins."""
    low = points.min(0)
    cell = np.ptp(points, 0).max() / CELLS
    corners = (points[triangles] - low) / cell + 1.5
    a, b, c = corners[:, 0], corners[:, 1], corners[:, 2]
    steps = int(np.ceil(np.linalg.norm(np.stack([b - a, c - a, c - b]), axis=2).max() * 2))
    filled = np.zeros(np.ceil(np.ptp(points, 0) / cell).astype(int) + 4, bool)
    for i in range(steps + 1):
        for j in range(steps + 1 - i):
            filled[tuple((a + (b - a) * i / steps + (c - a) * j / steps).astype(int).T)] = True
    outside = np.zeros_like(filled)
    outside[0, 0, 0] = True
    while True:
        grown = outside.copy()
        for axis in range(3):
            ahead, behind = [slice(None)] * 3, [slice(None)] * 3
            ahead[axis], behind[axis] = slice(1, None), slice(None, -1)
            grown[tuple(ahead)] |= outside[tuple(behind)]
            grown[tuple(behind)] |= outside[tuple(ahead)]
        grown &= ~filled
        if (grown == outside).all():
            return ~outside, low - 1.5 * cell, cell
        outside = grown


def surface(cells):
    """The outer faces of the cells, as triangles."""
    points, triangles = [], []
    for axis in range(3):
        u, v = np.eye(3, dtype=int)[[(axis + 1) % 3, (axis + 2) % 3]]
        for side in (0, 1):
            bare = np.argwhere(cells & ~np.roll(cells, 1 - 2 * side, axis))
            bare = bare + side * np.eye(3, dtype=int)[axis]
            quad = [bare, bare + u, bare + u + v, bare + v]
            if not side:
                quad.reverse()
            points.append(np.stack(quad, 1).reshape(-1, 3))
            first = sum(map(len, points[:-1])) + 4 * np.arange(len(bare))[:, None]
            triangles += [first + [0, 1, 2], first + [0, 2, 3]]
    points, index = np.unique(np.concatenate(points), axis=0, return_inverse=True)
    return points, index.reshape(-1)[np.concatenate(triangles)]


def volume(cells):
    """In cells. The ones with surface in them are half full on average: counted whole, a thin door frame looks solid."""
    deep = cells.copy()
    for axis in range(3):
        deep &= np.roll(cells, 1, axis) & np.roll(cells, -1, axis)
    return (cells.sum() + deep.sum()) / 2


def parts(points, triangles, hull_volume):
    """Points of each convex part, or nothing where one hull fits."""
    cells, low, cell = solid(points, triangles)
    if volume(cells) * cell ** 3 > ONE_HULL_FILLS * hull_volume:
        return []
    shape = coacd.Mesh(*surface(cells))
    found = coacd.run_coacd(shape, threshold=.1, max_convex_hull=MOST_PARTS, max_ch_vertex=32, decimate=True,
                            mcts_iterations=60, mcts_nodes=10, mcts_max_depth=2, resolution=1000)
    # The cells stick out of the prop. Pull the corners back onto it, but not those of cuts through its inside. A corner
    # can land beside the prop's own, so add the points of the prop that reach furthest.
    tree = BVHTree.FromPolygons(points.tolist(), triangles.tolist(), all_triangles=True)
    directions = np.stack(np.meshgrid(*[(-1, 0, 1)] * 3), -1).reshape(-1, 3)
    pieces = []
    for corners, sides in found:
        corners = low + np.array(corners) * cell
        a, b, c = corners[np.array(sides)].transpose(1, 0, 2)
        out = np.cross(b - a, c - a)
        within = points[(points @ out.T <= (a * out).sum(1) + 1e-9).all(1)]
        for corner in corners:
            nearest, _, _, distance = tree.find_nearest(Vector(corner))
            if distance < 1.5 * cell:
                corner[:] = nearest
        if len(within):
            corners = np.concatenate([corners, within[np.unique((within @ directions.T).argmax(0))]])
        pieces.append(corners)
    return pieces
