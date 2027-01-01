"""Reads a mesh model's own color grid at every texel. It holds several times more detail than one color per vertex of
the high mesh can carry. Runs in the TRELLIS env.

usage: python full_color.py <grid.npz> <places.npy> <out.npy> [<patches.npz> <JSON of what they are made of>]
places holds a point of the high mesh for every texel, in the mesh's own coordinates plus 10; about 0 where there is
none. Writes the values of the grid for each, 0 to 1: red, green, blue, roughness, metallic and opacity, 1 for
all but glass, and then the point they are from. Grids from before December 2026 have no opacity. Texels without a
point get those of the nearest one that has it, so smaller versions of the texture don't pull in a background.
"""
import itertools, json, sys

import cv2
import numpy as np
import torch

from character_head import depth_at

BATCH = 4_000_000
# Fur, hide, bark and cloth are at least this rough.
DULL = .6
# Glass comes out around half see-through, everything else at .98 and more.
GLASS = .8


def save(path, coords, values, to_grid):
    """to_grid is a 4x4 matrix from the mesh's coordinates to cells."""
    np.savez_compressed(path, coords=coords.cpu().numpy().astype(np.uint16), to_grid=np.asarray(to_grid, np.float64),
                        values=(values.clamp(0, 1) * 255).round().byte().cpu().numpy())


def key(x, y, z):
    return (x << 42) + (y << 21) + z


def sample(points, keys, values):
    """The cells within a cell and a half of every point, weighted smoothly by distance. The pattern of the grid doesn't
    show then. Also the sum of the weights, 0 where there are no cells."""
    middle = points.floor()
    away = points - middle - .5
    weights = torch.stack([(.5 - away) ** 2 / 2, .75 - away ** 2, (.5 + away) ** 2 / 2])
    centers = key(*middle.long().T)
    sums, total = values.new_zeros((len(points), values.shape[1])), values.new_zeros((len(points), 1))
    for x, y, z in itertools.product(range(3), repeat=3):
        wanted = centers + key(x - 1, y - 1, z - 1)
        place = torch.searchsorted(keys, wanted).clamp(max=len(keys) - 1)
        weight = (weights[x, :, 0] * weights[y, :, 1] * weights[z, :, 2] * (keys[place] == wanted))[:, None]
        sums += weight * values[place]
        total += weight
    return sums / total.clamp(min=1e-9), total[:, 0]


def read(grid, points):
    """Where the rebuilt surface left the cells behind, coarser ones fill in."""
    keys, order = key(*torch.as_tensor(grid["coords"].astype(np.int64), device=points.device).T).sort()
    values = torch.as_tensor(grid["values"], device=points.device)[order].float() / 255
    del order
    out, weight = sample(points, keys, values)
    while (missing := weight < 1e-4).any():
        points = points / 2
        # Halve all three packed coordinates without carrying a low bit into the next axis.
        parents = (keys & ~key(1, 1, 1)) >> 1
        keys, back, count = torch.unique(parents, return_inverse=True, return_counts=True)
        values = values.new_zeros((len(keys), values.shape[1])).index_add_(0, back, values) / count[:, None]
        del parents, back, count
        out[missing], weight[missing] = sample(points[missing], keys, values)
    if out.shape[1] == 5:  # older grids predate opacity, but the texture encoder needs all six channels
        out = torch.cat([out, torch.ones_like(out[:, :1])], 1)
    return out


def join(path, head, recolor, recolor_head, moved, seam):
    """Adds the grid of a new head to that of its body. moved says where a point of the head went. seam is what
    on_head() needs."""
    import os
    from pathlib import Path

    path = Path(path)
    with np.load(path) as grid, np.load(head) as head_grid:
        coords = grid["coords"].copy()
        to_grid = grid["to_grid"].copy()
        values = grid["values"].copy()
        head_coords = head_grid["coords"].copy()
        head_to_grid = head_grid["to_grid"].copy()
        head_values = head_grid["values"].copy()
    back = np.linalg.inv(to_grid)
    colors = lambda vals, points, change: np.c_[(change(points, vals[:, :3] / 255) * 255).clip(0, 255).round().astype(np.uint8), vals[:, 3:]]
    # A similarity is known from where it takes four points.
    corners = np.c_[moved(np.vstack([np.zeros(3), np.eye(3)])), np.ones(4)].T
    to_head = np.vstack([np.vstack([np.zeros(3), np.eye(3)]).T, np.ones(4)]) @ np.linalg.inv(corners)
    part = path.with_name(f".{path.stem}.{os.getpid()}.part.npz")
    try:
        np.savez_compressed(part, coords=coords, to_grid=to_grid,
                            values=colors(values, (coords + .5) @ back[:3, :3].T + back[:3, 3], recolor),
                            head_coords=head_coords, head_to_grid=head_to_grid @ to_head, **seam,
                            head_values=colors(head_values, None, lambda _, some: recolor_head(some)))
        os.replace(part, path)
    except Exception:
        part.unlink(missing_ok=True)
        raise


def on_head(points, grid):
    if "neck" in grid:
        return (points @ grid["neck_turn"].T if "neck_turn" in grid else points)[:, 2] > grid["neck"]
    return depth_at(points, *(grid[f"seam_{key}"] for key in ("depth", "low", "cell"))) > 0


def made_of(values, points, patches, metal, shiny):
    """Mesh models take grey fur and dark hide for polished or half metal, which looks like tin foil. Changes the values of
    these points to what each patch of the skin is said to be made of. metal, shiny: the patches that have some of it."""
    from scipy.spatial import cKDTree
    patch = patches["patch"][cKDTree(patches["v"]).query(points)[1]]
    bare = ~np.isin(patch, metal)
    values[bare, 4] = 0
    for i in np.setdiff1d(patch[bare], shiny):
        on = patch == i
        # an eye stays smoother than the face around it
        values[on, 3] = np.minimum(values[on, 3] + max(DULL - np.median(values[on, 3]), 0), 1)


def see_through(grid, points):
    """Which of these points, in the mesh's own coordinates, are glass."""
    values = grid["values"]
    # An average of opaque cells can never be glass. Most props need no grid lookup at all.
    if values.shape[1] < 6 or values[:, 5].min() >= GLASS * 255:
        return torch.zeros(len(points), dtype=torch.bool, device=points.device)
    matrix = torch.as_tensor(grid["to_grid"], device=points.device, dtype=torch.float32)
    opacity = {"coords": grid["coords"], "values": values[:, 5:6]}
    return torch.cat([read(opacity, part @ matrix[:3, :3].T + matrix[:3, 3])[:, 0] < GLASS for part in points.split(BATCH)])


if __name__ == "__main__":
    source, places, target, *told = sys.argv[1:]
    grid, places = np.load(source), np.load(places)
    found = places.min(2) > 5
    spots = places[found] - 10.0

    def colors_at(spots, grid):
        matrix = grid["to_grid"]
        points = torch.tensor(spots @ matrix[:3, :3].T + matrix[:3, 3], dtype=torch.float32)
        return np.concatenate([read(grid, part.cuda()).cpu().numpy() for part in points.split(BATCH)])

    colors = colors_at(spots, grid)
    if "head_coords" in grid:
        above = on_head(spots, grid)
        colors[above] = colors_at(spots[above], {key: grid[f"head_{key}"] for key in ("coords", "to_grid", "values")})
    if told:
        made_of(colors, spots, np.load(told[0]), **json.loads(told[1]))
    _, nearest = cv2.distanceTransformWithLabels((~found).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    order = np.empty(len(colors) + 1, np.int64)
    order[nearest[found]] = np.arange(len(colors))
    opacity = colors[:, 5:]
    opacity[opacity >= GLASS] = 1
    np.save(target, np.c_[colors, spots].astype(np.float32)[order[nearest]])
