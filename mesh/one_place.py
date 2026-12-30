"""Changes one place of a TRELLIS mesh and holds the rest. TRELLIS makes a mesh in steps: rough cells, a coarse and a
fine shape, and colors. Its samplers go from noise to a result, so holding the cells outside the place at what they
are in the mesh leaves only the place to make up, and it has to fit what is around it.

mesh_trellis.py uses the functions. As a script it shows a painter the place, tinted in the picture a mesh was built from:
usage: python one_place.py <cutout> <stem> <marks> <picture> <out.png>
marks is JSON, a list of [x, y, z, radius] in the coordinates of the mesh's .glb. For a place that the picture doesn't show
it renders the mesh from a side that does. A picture where something new at the place could reach the edge gets a border.
Then it prints {"view": [yaw, pitch, nearness], "border": share}, with null view for the picture's own camera and border
only when one was added. <out.png> has to end in -marked.png: the picture to change goes beside it as -side.png, and cut
out as -was.png. Runs in the TRELLIS env.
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

import full_color
import side_view

SAMPLERS = ("sparse_structure_sampler", "shape_slat_sampler", "tex_slat_sampler")
# Cells along each side of the unit cube. Every step's own grid is coarser by a power of two.
FINE = 128
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
# The coarse shape's upsampling counts in these.
UPSAMPLED = 512
# How much of a marked surface has to be in sight for a picture to show it. The rest can be its inner wall or its other side.
SHOWN = .25
# How much of a mesh and its picture has to be where the other one is for the picture to say where something is. Nearly all
# have over .95, the worst one that still worked .85, and a snake that bends another way than it was drawn .76.
FITS = .8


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
def holding(pipeline, before, place):
    """Lets a run change only the place. before is what every step has to end in outside of it, see encoding.py."""
    decoder = pipeline.models["shape_slat_decoder"]
    find_rough, upsample = pipeline.sample_sparse_structure, decoder.upsample
    held_steps = iter(zip(before, (None, 32, 64, 64)))

    def merged(new, old, count, scale=1):
        """The old cells outside the place and the new ones in it. new is scale times as fine."""
        stay = ~inside(place, old[:, 1:], count)
        come = inside(place, torch.div(new[:, 1:], scale, rounding_mode="floor"), count)
        old = old[stay]
        if scale > 1:  # the middles of the old cells
            old = torch.cat([old[:, :1], old[:, 1:] * scale + scale // 2], 1)
        return torch.cat([old, new[come]])

    def rough(*args, **options):
        return merged(find_rough(*args, **options), before[1][0], 32)

    def finer(*args, **options):
        return merged(upsample(*args, **options), before[2][0], 64, UPSAMPLED // 64)

    def hold_in(sampler, noise):
        """Puts what is outside the place back on its way from noise to where it has to end, after every step."""
        old, count = next(held_steps)
        if count is None:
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
            held = (known[found] == wanted) & ~inside(place, noise.coords[:, 1:], count)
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
            noise = hold_in(sampler, noise)
            try:
                return type(sampler).sample(sampler, model, noise, *args, **options)
            finally:
                del sampler.sample_once
        return sample

    pipeline.sample_sparse_structure, decoder.upsample = rough, finer
    for name in SAMPLERS:
        getattr(pipeline, name).sample = sampling(getattr(pipeline, name))
    try:
        yield
    finally:
        del pipeline.sample_sparse_structure, decoder.upsample
        for name in SAMPLERS:
            del getattr(pipeline, name).sample


def turned(marks):
    marks = np.array(json.loads(marks), np.float64)
    marks[:, :3] = marks[:, [0, 2, 1]] * [1, -1, 1]  # a glb has Y up
    return marks


class Look:
    """Where the points of a mesh are in the picture it was built from, or in one that a known camera made."""

    def __init__(self, cutout, stem, view=None):
        from creature.likeness import find_view, project
        mesh = trimesh.load(stem.with_name(f"{stem.name}.ply"), process=False)
        self.points, self.normals, self.colors = (
            torch.tensor(np.asarray(part), dtype=torch.float32, device=DEVICE)
            for part in (mesh.vertices, mesh.vertex_normals, np.asarray(mesh.visual.vertex_colors)[:, :3] / 255))
        self.faces = torch.tensor(np.asarray(mesh.faces), dtype=torch.int32, device=DEVICE)
        self.frame = frame_of(cutout)
        if view is None:
            picture = torch.tensor(np.asarray(framed(cutout, self.frame)), dtype=torch.float32, device=DEVICE) / 255
            view = find_view(self.points, self.colors, picture, 180)  # a prop can face any way
        self.project = lambda points: project(points, view)
        self.toward = -side_view.axes(view, DEVICE)[2]
        across, _ = self.project(self.points)
        low, high = across.min(0).values, across.max(0).values
        self.middle, self.extent = (low + high) / 2, (high - low).max()

    def fits(self, cutout):
        """Whether the picture shows the mesh as it is, give or take 2% of its width."""
        size, near = 96, np.ones((5, 5), np.uint8)
        drawn, built = np.zeros((2, size, size), np.uint8)
        left, top, width = self.frame * cutout.width
        # A tall off-center prop can put part of the square outside the image. Crop pads it like TRELLIS.
        square = cutout.getchannel("A").crop((left, top, left + width, top + width))
        drawn[:] = np.asarray(square.resize((size, size))) > 128
        shares = (self(self.points, 1)[0].cpu().numpy() - self.frame[:2]) / self.frame[2]
        across, down = (shares * size).astype(int).clip(0, size - 1).T
        built[down, across] = 1
        astray = drawn & ~cv2.dilate(built, near) | built & ~cv2.dilate(drawn, near)
        return 1 - (astray & 1).sum() / (drawn | built).sum() > FITS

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


def outward(middle, radius, look, points, normals):
    """Which way out it is at a mark: to the picture's camera, or where another one sees it best if that doesn't. The normals
    alone don't say, since most meshes have an inner wall too. Zero for a mark that touches nothing."""
    around = ((points - middle) ** 2).sum(1) < (.4 * radius) ** 2
    if not around.any():
        return torch.zeros(3, device=points.device)
    if side_view.in_sight(*look(points, 256), 256)[around].float().mean() > SHOWN:
        return look.toward
    view = side_view.best_view(points, normals, around, straight=True)
    return -side_view.axes(view, points.device)[2] if view else torch.zeros(3, device=points.device)


def room_for(marks, look, before, after, points):
    """A mesh fills the unit cube, so what was drawn past its ends has none left. How big it has to be, and then how far to
    move, for both to fit. Its size stays 1 where they do."""
    width = before.width
    was, now = (torch.tensor(np.asarray(cutout.getchannel("A").resize((width, width))), device=DEVICE) > 128 for cutout in (before, after))
    middles = 2 * cells(FINE).reshape(-1, 3)
    pixels, depth = look(middles, width)
    pixels = pixels.long()
    column, row = pixels.clamp(0, width - 1).T
    drawn = ((pixels >= 0) & (pixels < width)).all(1) & (now & ~was)[row, column]
    low, high = points.amin(0), points.amax(0)
    for *middle, radius in marks:
        middle = torch.tensor(middle, dtype=torch.float32, device=DEVICE)
        # The picture doesn't say how deep it goes, so only what is level with the mark counts.
        level = (depth - look(middle[None], width)[1]).abs() < 2 / FINE
        new = middles[drawn & level & (((middles - middle) ** 2).sum(1) < (2 * radius) ** 2)]
        if len(new):
            low, high = torch.minimum(low, new.amin(0)), torch.maximum(high, new.amax(0))
    # Pixels and cells are about this coarse.
    if max(-low.min(), high.max()) < .5 + 2 / FINE:
        return 1., torch.zeros(3, device=DEVICE)
    size = min(1., .98 / float((high - low).max()))
    return size, -size * (low + high) / 2


def reached(marks, look, before, after, points, normals, size=1., shift=0.):
    """Which cells of the unit cube change, when the mesh lies in it as room_for() says: those in the marks where the picture
    changed, and what the painter drew past them, pixels that changed and hang together with them. That goes up to twice
    as far out as a mark, and no deeper than it, since the picture doesn't say how deep. Into a body it goes half as
    deep, or a mark on the back would change the front too, and the picture says nothing about what it hides. points and
    normals are the surface of the mesh."""
    width = 256
    was, now = (cv2.GaussianBlur(np.asarray(cutout.resize((width, width), Image.Resampling.BOX), np.float32) / 255, (0, 0), 1)
                for cutout in (before, after))
    # Colors count only where there is something.
    changed = np.abs(was[:, :, :3] * was[:, :, 3:] - now[:, :, :3] * now[:, :, 3:]).max(2) > .15
    # Black additions and removals only change the silhouette.
    changed |= np.abs(was[:, :, 3] - now[:, :, 3]) > .15
    # Dark iron on dark wood hardly differs in places.
    changed = cv2.dilate(cv2.morphologyEx(changed.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)), np.ones((3, 3), np.uint8))
    tint = tint_of(marks, look, width)
    _, parts = cv2.connectedComponents(changed | tint)
    changed *= np.isin(parts, np.unique(parts[tint > 0])).astype(np.uint8)
    # With some room for the new to join the old.
    near = torch.tensor(cv2.dilate(changed, np.ones((15, 15), np.uint8)) > 0, device=DEVICE)
    changed = torch.tensor(changed > 0, device=DEVICE)
    middles = (cells(FINE).reshape(-1, 3) - shift) / size
    pixels, depth = look(middles, width)
    pixels = pixels.long()
    shown = ((pixels >= 0) & (pixels < width)).all(1)
    column, row = pixels.clamp(0, width - 1).T
    behind = depth - side_view.nearest(*look(points, width), width)[row, column]
    drawn = shown & changed[row, column]
    place = torch.zeros(len(middles), dtype=torch.bool, device=DEVICE)
    for *middle, radius in marks:
        middle = torch.tensor(middle, dtype=torch.float32, device=DEVICE)
        away = ((middles - middle) ** 2).sum(1)
        level = (depth - look(middle[None], width)[1]).abs() < radius
        shallow = (middles - middle) @ outward(middle, radius, look, points, normals) > -radius / 2
        marked = away < radius ** 2
        # What goes around something is marked behind it too, and there the picture can't say what changes.
        if behind[away.argmin()] < radius / 2:
            marked &= shown & near[row, column]
        place |= shallow & (marked | drawn & level & (behind < radius / 2) & (away < (2 * radius) ** 2))
    return place.reshape((FINE,) * 3)


def border_for(marks, look):
    """How wide a border a picture needs, in shares of its width, for what is new to reach twice as far out as the marks."""
    ball = F.normalize(torch.randn(2000, 3, generator=torch.Generator().manual_seed(0)), dim=1).to(DEVICE)
    ends = torch.cat([look(torch.tensor(middle, dtype=torch.float32, device=DEVICE) + ball * 2 * radius, 1)[0] for *middle, radius in marks])
    return max(0., float(-ends.min()), float(ends.max()) - 1)


def with_border(picture, border):
    """As large as before, with everything on it smaller."""
    edge = round(border * picture.width)
    # What is at the edge goes on, so a backdrop that isn't one plain color shows no frame.
    wider = cv2.copyMakeBorder(np.asarray(picture), edge, edge, edge, edge, cv2.BORDER_REPLICATE)
    return Image.fromarray(wider).resize(picture.size, Image.Resampling.LANCZOS)


def head_marked(stem, marks):
    """Whether a mark is on a head that was built from a close-up."""
    path = stem.with_name(f"{stem.name}.grid.npz")
    if not path.exists():
        return False
    with np.load(path) as grid:
        return "head_coords" in grid and bool(full_color.on_head(np.asarray(marks)[:, :3], grid).any())


def show(cutout, stem, marks, picture, out):
    cutout = Image.open(cutout)
    look, view = Look(cutout, stem), None
    marks, picture = turned(marks), Image.open(picture).convert("RGB")
    marked = torch.zeros(len(look.points), dtype=torch.bool, device=DEVICE)
    for *middle, radius in marks:
        marked |= ((look.points - torch.tensor(middle, dtype=torch.float32, device=DEVICE)) ** 2).sum(1) < radius ** 2
    if not marked.any():
        raise SystemExit("There is nothing at the marked spot.")
    size = 256
    if not look.fits(cutout) or side_view.in_sight(*look(look.points, size), size)[marked].float().mean() < SHOWN:
        if head_marked(stem, marks):
            raise SystemExit("A head built from a close-up can only be changed where its picture shows it.")
        view = side_view.best_view(look.points, look.normals, marked)
        if not view:
            raise SystemExit("Nothing shows the marked spot from outside, so it can't be changed there.")
        cutout = side_view.render(look.points, look.faces, look.colors, view)
        picture = side_view.on_grey(cutout)
        look = Look(cutout, stem, view)
    border = border_for(marks, look)
    if border:
        cutout, picture = with_border(cutout, border), with_border(picture, border)
        look.frame = (look.frame + [border, border, 0]) / (1 + 2 * border)
    if view or border:
        cutout.save(out.with_name(out.name.replace("-marked", "-was")))
        picture.save(out.with_name(out.name.replace("-marked", "-side")))
        print(json.dumps({"view": view, **({"border": border} if border else {})}))
    shown = np.asarray(picture, np.float32)
    tint = tint_of(marks, look, picture.width)[:, :, None] > 0
    Image.fromarray(np.where(tint, shown * .5 + np.array([255, 0, 0]) * .5, shown).astype(np.uint8)).save(out)


if __name__ == "__main__":
    show(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), Path(sys.argv[5]))
