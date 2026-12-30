"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_likeness_test.py. Runs on the CPU."""
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh'))
from creature import likeness
import tones


def head(eyes=(.1, .1, .1), cheeks=(.8, .6, .5)):
    """An egg with a nose, dark hair on top and two eyes, facing -Y."""
    around, up = np.meshgrid(np.linspace(0, 2 * np.pi, 1600), np.linspace(-1, 1, 1200))
    reach = np.sqrt(1 - up ** 2) * .3
    points = np.stack([reach * np.sin(around), -reach * np.cos(around), up * .45], 2).reshape(-1, 3)
    points[:, 1] -= .08 * np.exp(-((points[:, 0] / .03) ** 2 + (points[:, 2] / .06) ** 2)) * (points[:, 1] < 0)
    colors = np.tile(cheeks, (len(points), 1))
    colors[points[:, 2] > .25] = [.2, .15, .1]
    for side in (-.1, .1):
        colors[(np.hypot(points[:, 0] - side, points[:, 2] - .1) < .035) & (points[:, 1] < 0)] = eyes
    return torch.tensor(points, dtype=torch.float32), torch.tensor(colors, dtype=torch.float32)


# A flat, single-color bracket still has a right side, both for edits and matching paint.
x, z = torch.meshgrid(torch.linspace(-.4, .4, 120), torch.linspace(-.5, .5, 150), indexing='ij')
keep = (x < -.18) | (z < -.28)
points = torch.stack([x[keep], torch.zeros_like(x[keep]), z[keep]], 1)
plain = torch.full_like(points, .5)
picture = likeness.seen(points, plain, (0., 0., .2), 96)[0]
found = likeness.find_view(points, plain, picture, 180)
shown = likeness.seen(points, plain, found, 96)[1]
assert (shown == (picture[:, :, 0] > 0)).float().mean() > .99, found
cells, *_ = tones.seen_from(points.numpy(), 0, 0, 0)
colors, covered = tones.average(cells, plain.numpy())
assert tones.lined_up(points.numpy(), plain.numpy(), colors, covered, 180)[0] > .99

turned = (.4, .2, .3)
picture = likeness.seen(*head(), turned, 1024)[0]
found = likeness.find_view(*head(), picture)
assert abs(found[0] - turned[0]) < .1 and abs(found[1] - turned[1]) < .1, found
aside = (1.6, .2, .3)  # a prop can face any way
found_aside = likeness.find_view(*head(), likeness.seen(*head(), aside, 1024)[0], 180)
assert abs(np.angle(np.exp(1j * (found_aside[0] - aside[0])))) < .15, found_aside

off = {name: likeness.difference(*made, found, picture, (.1, .1, .8)) for name, made in
       {'same': head(), 'white eyes': head(eyes=(.9, .9, .9)), 'green': head(cheeks=(.5, .8, .5))}.items()}
assert off['same'] < off['white eyes'] and off['same'] < off['green'], off
lost = {name: likeness.missing(*made, found, picture, (.1, .1, .8)) for name, made in
        {'same': head(), 'no eyes': head(eyes=(.8, .6, .5)), 'white eyes': head(eyes=(.95, .95, .95))}.items()}
assert lost['same'] < .1 and lost['same'] < min(lost['no eyes'], lost['white eyes']) - .1, lost
print('ok')
