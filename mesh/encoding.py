"""Turns a finished mesh back into what TRELLIS's steps end in: rough cells, a coarse and a fine shape, and colors. So
one_place.py can hold on to any mesh, also one that was touched up. Runs in the TRELLIS env."""
import os
from pathlib import Path

import cumesh
import numpy as np
import o_voxel
import torch
from trellis2 import models
from trellis2.modules.sparse import SparseTensor

import full_color
from one_place import key
from simplify import drop_hidden

ROUGH_ENCODER = Path(os.environ["MESH_MODELS"]) / "trellis2/rough_encoder"
# More cells than this don't fit on the GPU at once. A chest has 9 million.
MOST_CELLS = 5_000_000
# How many of the encoded cells around a slice it is encoded with.
MARGIN = 6


def encoder(path):
    return models.from_pretrained(str(path)).eval().cuda()


def in_slices(encode, coords, *feats):
    """Encodes a part of the cells at a time, each with some of its neighbors. In the order of key()."""
    blocks = coords[:, 1:] // 16
    axis = int((blocks.amax(0) - blocks.amin(0)).argmax())
    at = blocks[:, axis]
    counts = torch.bincount(at, minlength=64).tolist()
    low, parts = 0, []
    while low < 64:
        high = low + 1
        while high < 64 and sum(counts[max(low - MARGIN, 0):high + 1 + MARGIN]) < MOST_CELLS:
            high += 1
        part = (at >= low - MARGIN) & (at < high + MARGIN)
        if part.any():
            cells = SparseTensor(feats=feats[0][part], coords=coords[part])
            made = encode(cells, *(cells.replace(feat[part]) for feat in feats[1:]))
            own = (made.coords[:, 1 + axis] >= low) & (made.coords[:, 1 + axis] < high)
            parts.append((made.coords[own].int(), made.feats[own].float()))
        low = high
    coords, values = (torch.cat(part) for part in zip(*parts))
    order = key(coords).argsort()
    return coords[order], values[order]


def standard(values, scale):
    mean, std = (torch.tensor(scale[part], device="cuda")[None] for part in ("mean", "std"))
    return (values - mean) / std


def paint_of(stem, grid, vertices, faces, vertex_colors):
    """A function from points in the unit cube to color, metallic, roughness and alpha, which is how TRELLIS orders them."""
    if grid:
        to_grid = torch.tensor(grid["to_grid"], dtype=torch.float32, device="cuda")
        return lambda points: full_color.read(grid, points @ to_grid[:3, :3].T + to_grid[:3, 3])[:, [0, 1, 2, 4, 3, 5]]
    material = torch.tensor(np.load(stem.with_name(f"{stem.name}.material.npy")), device="cuda").float() / 255
    paint = torch.cat([vertex_colors, material[:, [1, 0]], torch.ones_like(material[:, :1])], 1)
    surface = cumesh.cuBVH(vertices, faces)

    def nearest(points):
        _, face, corners = surface.unsigned_distance(points, return_uvw=True)
        return (paint[faces[face.long()].long()] * corners.unsqueeze(-1)).sum(1)
    return nearest


@torch.no_grad()
def encode(stem, vertices, faces, vertex_colors, size, shift, ckpts, shape_scale, color_scale):
    """What one_place.holding() needs of the mesh, lying in the unit cube as one_place.room_for() says. The scales are what
    TRELLIS divides by before it samples."""
    path = stem.with_name(f"{stem.name}.grid.npz")
    grid = dict(np.load(path)) if path.exists() else None
    # Rebuilding wrapped both sides of every wall. TRELLIS's own surfaces, which the encoder knows, have one.
    skin = cumesh.CuMesh()
    skin.init(vertices, faces)
    drop_hidden(skin, grid)
    points, triangles = skin.read()
    # It can reach a hair out of the cube.
    points, triangles = (points * size + shift).clamp(-.4999, .4999).cpu(), triangles.cpu()
    del skin
    shapes, shape_encoder = [], encoder(f"{ckpts}/shape_enc_next_dc_f16c32_fp16")
    for count in (512, 1024):
        cells, middles, crossed = o_voxel.convert.mesh_to_flexible_dual_grid(
            points, triangles, grid_size=count, aabb=[[-.5] * 3, [.5] * 3], face_weight=1., boundary_weight=.2,
            regularization_weight=1e-2, timing=False)
        coords = torch.cat([torch.zeros_like(cells[:, :1]), cells], 1).cuda()
        coarse, values = in_slices(shape_encoder, coords, (middles * count - cells).cuda(), crossed.cuda())
        shapes.append((coarse, standard(values, shape_scale)))
    del shape_encoder
    paint = paint_of(stem, grid, vertices, faces, vertex_colors)
    painted = torch.cat([paint(((part[:, 1:] + .5) / 1024 - .5 - shift) / size) for part in coords.split(2_000_000)])
    coarse, values = in_slices(encoder(f"{ckpts}/tex_enc_next_dc_f16c32_fp16"), coords, painted * 2 - 1)
    filled = torch.zeros((1, 1, 64, 64, 64), device="cuda")
    filled[0, 0][tuple(coarse[:, 1:].long().T)] = 1
    rough = encoder(ROUGH_ENCODER)(filled).float()
    torch.cuda.empty_cache()
    return [rough, *shapes, (coarse, standard(values, color_scale))]
