"""Pictures of a mesh from the side that shows a spot best, for a painter to change where the mesh's own picture shows nothing.
one_place.py uses it."""
import numpy as np
import torch
from PIL import Image

from creature.likeness import project

SIZE = 1024
MARGIN = 1.15
NEAR = .3
GREY = .78


def axes(view, device):
    """What a camera has to its right, above it and behind what it looks at, as project() lays it out."""
    yaw, pitch, _ = view
    right = np.array([np.cos(yaw), np.sin(yaw), 0])
    away = np.array([-np.sin(yaw) * np.cos(pitch), np.cos(yaw) * np.cos(pitch), -np.sin(pitch)])
    return torch.tensor(np.stack([right, np.cross(right, away), away]), dtype=torch.float32, device=device)


def framing(points, view):
    across, _ = project(points, view)
    low, high = across.min(0).values, across.max(0).values
    return (low + high) / 2, (high - low).max() * MARGIN


def nearest(pixels, depth, size):
    """How far away the surface is at every spot of a square picture, down and across, infinite where there is none.
    pixels: across and down."""
    across, down = pixels.long().clamp(0, size - 1).T
    far = torch.full((size * size,), torch.inf, device=depth.device)
    return far.scatter_reduce(0, down * size + across, depth, "amin").reshape(size, size)


def in_sight(pixels, depth, size):
    """Which points nothing is clearly in front of."""
    across, down = pixels.long().clamp(0, size - 1).T
    return depth < nearest(pixels, depth, size)[down, across] + .03


def best_view(points, normals, marked, straight=False):
    """The camera that sees most of the marked points, None if no side shows them. Unless it should look straight at them,
    it is about 40 degrees to the side: a box seen straight on doesn't show how deep it is, and TRELLIS then builds torn
    things on it."""
    size = 256

    def shown(view):
        across, depth = project(points, view)
        middle, extent = framing(points, view)
        seen = in_sight(((across - middle) / extent + .5) * size, depth.float(), size)[marked]
        facing = -(normals[marked] @ axes(view, points.device)[2])
        # From far above, a painter has a harder time, and pictures of things from below are rare.
        return float((seen * (facing if straight else torch.minimum(facing, 1.5 - facing)).clamp(min=0)).mean()) * (1 - (.15 if view[1] >= 0 else .5) * abs(view[1]))
    views = [(float(yaw), pitch, NEAR) for yaw in np.radians(range(-180, 180, 15)) for pitch in (0., .2, .5, 1.2, -.4, -1.2)]
    best = max(views, key=shown)
    return best if shown(best) > .07 else None


def render(points, faces, colors, view):
    """The mesh in its own colors, lit softly, as RGBA. Colors from 0 to 1."""
    import cumesh
    right, up, away = axes(view, points.device)
    middle, extent = framing(points, view)
    side = SIZE * 2
    down, across = torch.meshgrid(*[(torch.arange(side, device=points.device) + .5) / side - .5] * 2, indexing="ij")
    across, down = (across * extent + middle[0])[..., None], (down * extent + middle[1])[..., None]
    rays = view[2] * (across * right - down * up) + away
    starts = across * right - down * up - rays
    rays = rays / rays.norm(dim=-1, keepdim=True)
    hits, hit_faces, _ = cumesh.cuBVH(points, faces).ray_trace(starts.reshape(-1, 3), rays.reshape(-1, 3).contiguous())
    corners = faces[hit_faces.clamp(min=0).long()].long()
    a, b, c = (points[corners[:, i]] for i in range(3))
    across_face = torch.linalg.cross(b - a, c - a)
    weights = torch.stack([torch.linalg.cross(c - b, hits - b).norm(dim=1), torch.linalg.cross(a - c, hits - c).norm(dim=1),
                           torch.linalg.cross(b - a, hits - a).norm(dim=1)], 1)
    weights = weights / weights.sum(1, keepdim=True).clamp(min=1e-12)
    light = .8 + .35 * (torch.nn.functional.normalize(across_face, dim=1) @ (.5 * up - .3 * right - away)).abs().clamp(max=1)
    color = ((colors[corners] * weights[..., None]).sum(1) * light[:, None]).clamp(0, 1)
    covered = (hit_faces >= 0)[:, None].float()
    picture = torch.cat([color * covered, covered], 1).reshape(side, side, 4).permute(2, 0, 1)[None]
    picture = torch.nn.functional.avg_pool2d(picture, 2)[0].permute(1, 2, 0)
    picture = torch.cat([picture[..., :3] / picture[..., 3:].clamp(min=1e-3), picture[..., 3:]], 2)
    return Image.fromarray((picture * 255).round().byte().cpu().numpy())


def on_grey(cutout):
    """As every picture is drawn."""
    grey = Image.new("RGBA", cutout.size, (*[round(GREY * 255)] * 3, 255))
    return Image.alpha_composite(grey, cutout).convert("RGB")
