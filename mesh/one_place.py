"""Changes one place of a TRELLIS mesh and holds the rest. TRELLIS makes a mesh in steps: rough cells, a coarse and a
fine shape, and colors. Its samplers go from noise to a result, so holding the cells outside the place at what they
became before leaves only the place to make up, and it has to fit what is around it.

mesh_trellis.py uses the functions. As a script it shows a painter the place, tinted in the picture a mesh was built from:
usage: python one_place.py <cutout> <stem> <marks> <picture> <out.png>
marks is JSON, a list of [x, y, z, radius] in the coordinates of the mesh's .glb. Runs in the TRELLIS env.
"""
import json
import sys
from contextlib import contextmanager
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
import trimesh
from PIL import Image

SAMPLERS = ("sparse_structure_sampler", "shape_slat_sampler", "tex_slat_sampler")
# Cells along each side of the unit cube. Every step's own grid is coarser by a power of two.
FINE = 128
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
# The coarse shape's upsampling counts in these.
UPSAMPLED = 512


def frame_of(cutout):
    """The square TRELLIS cuts out of a picture, as left, top and size in shares of its width and height."""
    rows, columns = np.nonzero(np.asarray(cutout)[:, :, 3] > .8 * 255)
    top, bottom, left, right = rows.min(), rows.max(), columns.min(), columns.max()
    size = max(right - left, bottom - top) // 2 * 2
    return np.array([(left + right) / 2 - size / 2, (top + bottom) / 2 - size / 2, size]) / cutout.width


def framed(cutout, frame):
    """A cutout on black, as TRELLIS wants it. The frame of another picture keeps both the same size and place."""
    left, top, size = np.asarray(frame) * cutout.width
    part = np.asarray(cutout.crop([round(edge) for edge in (left, top, left + size, top + size)]), np.float32) / 255
    picture = Image.fromarray((part[:, :, :3] * part[:, :, 3:] * 255).astype(np.uint8))
    return picture.resize((1024, 1024), Image.Resampling.LANCZOS) if picture.width > 1024 else picture


def cells(count):
    side = (torch.arange(count, device=DEVICE) + .5) / count - .5
    return torch.stack(torch.meshgrid(side, side, side, indexing="ij"), -1)


def place_of(marks):
    """Which cells of the unit cube lie in one of the marks."""
    middles = cells(FINE)
    place = torch.zeros((FINE,) * 3, dtype=torch.bool, device=DEVICE)
    for *middle, radius in marks:
        place |= ((middles - torch.tensor(middle, device=DEVICE)) ** 2).sum(-1) < radius ** 2
    return place


def inside(place, coords, count):
    """Which cells of a grid with count cells a side touch the place."""
    if FINE % count == 0:
        place = F.max_pool3d(place[None, None].float(), FINE // count)[0, 0] > 0
    x, y, z = ((coords.float() + .5) * len(place) / count).long().T
    return place[x, y, z]


def key(coords):
    return (coords[:, 1].long() << 42) + (coords[:, 2].long() << 21) + coords[:, 3].long()


@contextmanager
def steps(pipeline, before=None, place=None):
    """Notes what every step of a run ends in. With the notes of an earlier run, everything outside place ends in the
    same again."""
    notes = []
    decoder = pipeline.models["shape_slat_decoder"]
    find_rough, upsample = pipeline.sample_sparse_structure, decoder.upsample

    def merged(new, old, count, scale=1):
        """The old cells outside the place and the new ones in it. new is scale times as fine."""
        stay = ~inside(place, old[:, 1:], count)
        come = inside(place, torch.div(new[:, 1:], scale, rounding_mode="floor"), count)
        old = old[stay]
        if scale > 1:  # the middles of the old cells
            old = torch.cat([old[:, :1], old[:, 1:] * scale + scale // 2], 1)
        return torch.cat([old, new[come]])

    def rough(*args, **options):
        new = find_rough(*args, **options)
        return new if before is None else merged(new, before[1][0], 32)

    def finer(*args, **options):
        new = upsample(*args, **options)
        return new if before is None else merged(new, before[2][0], 64, UPSAMPLED // 64)

    def holding(sampler, noise, old):
        """Puts what is outside the place back on its way from noise to where it ended before, after every step."""
        if len(notes) == 0:
            side = noise.shape[-1]
            coords = torch.nonzero(torch.ones((side,) * 3, device=DEVICE))
            held = ~inside(place, coords, side).reshape(1, 1, side, side, side)
            still = torch.randn_like(old)

            def hold(x, t):
                return torch.where(held, (1 - t) * old + t * still, x)
        else:
            coords, values = old
            known, order = key(coords).sort()
            wanted = key(noise.coords)
            found = torch.searchsorted(known, wanted).clamp(max=len(known) - 1)
            held = (known[found] == wanted) & ~inside(place, noise.coords[:, 1:], 32 if len(notes) == 1 else 64)
            values = values[order[found[held]]]
            still = torch.randn_like(values)

            def hold(x, t):
                feats = x.feats.clone()
                feats[held] = ((1 - t) * values + t * still).to(feats.dtype)
                return x.replace(feats)
        once = sampler.sample_once

        def held_once(model, x, t, t_after, *args, **options):
            made = once(model, x, t, t_after, *args, **options)
            made.pred_x_prev = hold(made.pred_x_prev, t_after)
            return made
        sampler.sample_once = held_once
        return hold(noise, 1)

    def sampling(sampler):
        def sample(model, noise, *args, **options):
            if before is not None:
                noise = holding(sampler, noise, before[len(notes)])
            try:
                made = type(sampler).sample(sampler, model, noise, *args, **options)
            finally:
                vars(sampler).pop("sample_once", None)
            notes.append(made.samples if isinstance(noise, torch.Tensor) else (made.samples.coords, made.samples.feats))
            return made
        return sample

    pipeline.sample_sparse_structure, decoder.upsample = rough, finer
    for name in SAMPLERS:
        getattr(pipeline, name).sample = sampling(getattr(pipeline, name))
    try:
        yield notes
    finally:
        del pipeline.sample_sparse_structure, decoder.upsample
        for name in SAMPLERS:
            del getattr(pipeline, name).sample


def share_same(notes, vertices):
    """How much of a mesh and of the cells that a run ended with is in the same place, give or take a cell. The same shape
    can come out a fraction of a cell further when TRELLIS runs again, which crosses into the next cell in many places."""
    def grid(x, y, z):
        filled = torch.zeros((1, 1, 64, 64, 64), device=DEVICE)
        filled[0, 0, x, y, z] = 1
        return filled
    run = grid(*notes[2][0][:, 1:].long().T)
    mesh = grid(*((torch.tensor(np.asarray(vertices), device=DEVICE) + .5) * 64).long().clamp(0, 63).T)
    return min(float((F.max_pool3d(other, 3, 1, 1) * own).sum() / own.sum()) for own, other in ((mesh, run), (run, mesh)))


def save(path, notes, frame):
    """Half precision is far finer than what can be seen."""
    first, *rest = notes
    np.savez(path, frame=frame, rough=first.cpu().numpy().astype(np.float16), **{
        f"{name}_{i}": values.cpu().numpy().astype(kind) for i, step in enumerate(rest, 1)
        for name, values, kind in zip(("coords", "values"), step, (np.int16, np.float16))})


def load(path):
    with np.load(path) as saved:
        steps = [(torch.tensor(saved[f"coords_{i}"].astype(np.int32), device=DEVICE),
                  torch.tensor(saved[f"values_{i}"], dtype=torch.float32, device=DEVICE)) for i in (1, 2, 3)]
        return [torch.tensor(saved["rough"], dtype=torch.float32, device=DEVICE), *steps], saved["frame"]


def turned(marks):
    marks = np.array(json.loads(marks), np.float64)
    marks[:, :3] = marks[:, [0, 2, 1]] * [1, -1, 1]  # a glb has Y up
    return marks


class Look:
    """Where the points of a mesh are in the picture it was built from."""

    def __init__(self, cutout, stem):
        from creature.likeness import find_view, project
        mesh = trimesh.load(stem.with_name(f"{stem.name}.ply"), process=False)
        colors = np.asarray(mesh.visual.vertex_colors)[:, :3] / 255
        self.points, colors = (torch.tensor(np.asarray(part), dtype=torch.float32, device=DEVICE) for part in (mesh.vertices, colors))
        self.frame = frame_of(cutout)
        picture = torch.tensor(np.asarray(framed(cutout, self.frame)), dtype=torch.float32, device=DEVICE) / 255
        view = find_view(self.points, colors, picture, 180)  # a prop can face any way
        self.project = lambda points: project(points, view)
        across, _ = self.project(self.points)
        low, high = across.min(0).values, across.max(0).values
        self.middle, self.extent = (low + high) / 2, (high - low).max()

    def __call__(self, points, width):
        """Pixels across and down in a picture of that width, and how far away each point is."""
        across, depth = self.project(points)
        shares = ((across - self.middle) / self.extent + .5) * self.frame[2] + torch.tensor(self.frame[:2], device=DEVICE)
        return shares.float() * width, depth.float()


def tint_of(marks, look, width):
    """Which pixels of a square picture the marks cover."""
    tint = np.zeros((width, width), np.uint8)
    ball = F.normalize(torch.randn(2000, 3, generator=torch.Generator().manual_seed(0)), dim=1).to(DEVICE)
    for *middle, radius in marks:
        outline, _ = look(torch.tensor(middle, dtype=torch.float32, device=DEVICE) + ball * radius, width)
        cv2.fillConvexPoly(tint, cv2.convexHull(outline.round().int().cpu().numpy()), 1)
    return tint


def reached(place, marks, look, before, after):
    """The place with what the painter drew past the marks: pixels that changed and hang together with them. Up to twice
    as far out as a mark, and no deeper than it, since the picture doesn't say how deep."""
    size = 256
    was, now = (cv2.GaussianBlur(np.asarray(cutout.resize((size, size), Image.Resampling.BOX), np.float32) / 255, (0, 0), 1)
                for cutout in (before, after))
    # Colors count only where there is something.
    changed = np.abs(was[:, :, :3] * was[:, :, 3:] - now[:, :, :3] * now[:, :, 3:]).max(2) > .15
    tint = tint_of(marks, look, size)
    _, parts = cv2.connectedComponents(cv2.dilate(changed.astype(np.uint8), np.ones((3, 3), np.uint8)) | tint)
    connected = torch.tensor(np.isin(parts, np.unique(parts[tint > 0])), device=DEVICE)
    middles = cells(FINE).reshape(-1, 3)
    pixels, depth = look(middles, size)
    pixels = pixels.long()
    shown = ((pixels >= 0) & (pixels < size)).all(1)
    column, row = pixels.clamp(0, size - 1).T
    drawn = shown & connected[row, column]
    grown = place.reshape(-1).clone()
    for *middle, radius in marks:
        middle = torch.tensor(middle, dtype=torch.float32, device=DEVICE)
        near = ((middles - middle) ** 2).sum(1) < (2 * radius) ** 2
        grown |= drawn & near & ((depth - look(middle[None], size)[1]).abs() < radius)
    return grown.reshape(place.shape)


def show(cutout, stem, marks, picture, out):
    look = Look(Image.open(cutout), stem)
    marks, picture = turned(marks), Image.open(picture).convert("RGB")
    # A surface is hidden when something is clearly nearer to the camera at the same spot.
    size = 256
    spot, depth = look(look.points, size)
    spot = spot.long().clamp(0, size - 1)
    spot = spot[:, 1] * size + spot[:, 0]
    nearest = torch.full((size * size,), torch.inf, device=DEVICE).scatter_reduce(0, spot, depth, "amin")
    seen = depth < nearest[spot] + .03
    marked = torch.zeros(len(look.points), dtype=torch.bool, device=DEVICE)
    for *middle, radius in marks:
        marked |= ((look.points - torch.tensor(middle, dtype=torch.float32, device=DEVICE)) ** 2).sum(1) < radius ** 2
    if not marked.any():
        raise SystemExit("There is nothing at the marked spot.")
    if seen[marked].float().mean() < .1:
        raise SystemExit("The picture doesn't show the marked spot, so it can't be changed there. Mark a spot that the picture shows.")
    shown = np.asarray(picture, np.float32)
    tint = tint_of(marks, look, picture.width)[:, :, None] > 0
    Image.fromarray(np.where(tint, shown * .5 + np.array([255, 0, 0]) * .5, shown).astype(np.uint8)).save(out)


if __name__ == "__main__":
    show(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), Path(sys.argv[5]))
