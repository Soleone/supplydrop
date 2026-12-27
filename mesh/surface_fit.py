"""Fit a simplified Blender mesh to its high-poly bake source before UV unwrapping."""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def refit(mesh, source, limit):
    """Fit the coarse shell to the bake source, easing off around folds and layer crossings."""
    # CuMesh can split a seam into coincident vertices. Move them together without welding the topology.
    positions = np.array([v.co[:] for v in mesh.vertices])
    start, index = np.unique(positions, axis=0, return_inverse=True)
    index = index.ravel()
    faces = index[np.asarray([p.vertices[:] for p in mesh.polygons])]
    triangles = faces.tolist()
    edges = np.unique(np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1), axis=0)
    a, b = np.concatenate([edges, edges[:, ::-1]]).T
    neighbors = np.maximum(np.bincount(a, minlength=len(start)), 1)[:, None]

    def capped(move):
        return move * limit / np.maximum(limit, np.linalg.norm(move, axis=1, keepdims=True))

    # Neighbors that land on different details leave dents, so their moves are averaged. That rounds edges off, and
    # the second pass brings them back.
    move = np.zeros_like(start)
    for _ in range(2):
        step = capped(np.array([source.closest_point_on_mesh(Vector(p))[1][:] for p in start + move]) - start - move)
        for _ in range(2):
            around = np.stack([np.bincount(a, step[b, axis], len(start)) for axis in range(3)], axis=1)
            step = (step + around / neighbors) / 2
        move += step
    move = capped(move)

    def normals(points):
        a, b, c = points[faces].transpose(1, 0, 2)
        return np.cross(b - a, c - a)

    def crossings(points):
        tree = BVHTree.FromPolygons(points.tolist(), triangles, all_triangles=True)
        return {(i, j) for i, j in tree.overlap(tree) if i < j and set(triangles[i]).isdisjoint(triangles[j])}

    original = crossings(start)
    before = normals(start)
    area = np.linalg.norm(before, axis=1)
    tries = np.zeros(len(start), dtype=int)
    share = np.ones(len(start))
    # One cell of difference in the move takes at least four cells of surface.
    reach = np.linalg.norm(start[a] - start[b], axis=1) / limit / 4
    while True:
        points = start + move * share[:, None]
        after = normals(points)
        # Keep half the projected area and limit normal rotation to about 37 degrees.
        bad = (before * after).sum(1) < area * np.maximum(.5 * area, .8 * np.linalg.norm(after, axis=1))
        for i, j in crossings(points) - original:
            bad[i] = bad[j] = True
        if not bad.any():
            mesh.vertices.foreach_set("co", points[index].ravel())
            mesh.update()
            return
        # Each vertex eases off on its own count, and takes its neighbors along so it leaves no dent.
        # This always ends: with no moves left a face is exactly as it was (float64, or slivers round differently).
        held = np.unique(faces[bad])
        tries[held] += 1
        share[held] *= np.where(tries[held] < 5, .5, 0)
        while True:
            eased = share.copy()
            np.minimum.at(eased, a, share[b] + reach)
            settled = (share - eased).max() < 1e-3
            share = eased
            if settled:
                break
