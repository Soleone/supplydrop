"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_place_test.py. Needs no GPU."""
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
import one_place
import side_view


class Cells:
    """What a sampler needs of TRELLIS's SparseTensor."""

    def __init__(self, coords, feats):
        self.coords, self.feats = coords, feats

    def replace(self, feats):
        return Cells(self.coords, feats)


class Sampler:
    """Ends in the model's number everywhere."""

    def sample_once(self, model, x, t, t_after):
        shift = (t - t_after) / t
        made = x + (model - x) * shift if isinstance(x, torch.Tensor) else x.replace(x.feats + (model - x.feats) * shift)
        return SimpleNamespace(pred_x_prev=made)

    def sample(self, model, noise):
        for t, t_after in ((1, .5), (.5, 0)):
            noise = self.sample_once(model, noise, t, t_after).pred_x_prev
        return SimpleNamespace(samples=noise)


def slab(height, count):
    """All cells of a grid up to a height, with the batch number TRELLIS puts first."""
    coords = torch.nonzero(torch.ones(count, count, height, device=one_place.DEVICE)).int()
    return torch.cat([torch.zeros_like(coords[:, :1]), coords], 1)


class Decoder:
    def __init__(self, pipeline):
        self.pipeline = pipeline

    def upsample(self):
        return slab(self.pipeline.height * 2, 64) * torch.tensor([1, 8, 8, 8], device=one_place.DEVICE)


class Pipeline:
    """The order TRELLIS works in. height is how many of 32 layers of cells are filled."""

    def __init__(self, height):
        self.height = height
        self.models = {"shape_slat_decoder": Decoder(self)}
        for name in one_place.SAMPLERS:
            setattr(self, name, Sampler())

    def sample_sparse_structure(self):
        self.sparse_structure_sampler.sample(self.value, torch.randn(1, 8, 16, 16, 16, device=one_place.DEVICE))
        return slab(self.height, 32)

    def run(self, value):
        self.value = value
        coarse = self.sample_sparse_structure()
        self.shape_slat_sampler.sample(value, Cells(coarse, torch.randn(len(coarse), 4, device=one_place.DEVICE)))
        fine = self.models["shape_slat_decoder"].upsample()
        fine = torch.cat([fine[:, :1], ((fine[:, 1:] + .5) / 512 * 64).int()], 1).unique(dim=0)
        for sampler in (self.shape_slat_sampler, self.tex_slat_sampler):
            sampler.sample(value, Cells(fine, torch.randn(len(fine), 4, device=one_place.DEVICE)))


class PlaceTest(unittest.TestCase):
    def test_only_the_place_changes_and_everything_else_ends_as_it_was(self):
        pipeline = Pipeline(16)
        with one_place.steps(pipeline) as before:
            pipeline.run(1.)
        pipeline.height = 24
        place = one_place.place_of([[0, 0, .1, .2]])
        with one_place.steps(pipeline, before, place) as after:
            pipeline.run(5.)
        self.assertFalse(after[1][0].is_floating_point() or after[2][0].is_floating_point())
        for (coords, values), (old, _), count in zip(after[1:], before[1:], (32, 64, 64)):
            inside = one_place.inside(place, coords[:, 1:], count)
            self.assertTrue((values[inside] == 5).all())
            self.assertTrue((values[~inside] == 1).all())
            self.assertGreater(int(coords[inside, 3].max()), int(old[:, 3].max()), "it can grow in the place")
            self.assertEqual(len(coords[~inside]), int((~one_place.inside(place, old[:, 1:], count)).sum()))
        slab_points = (before[2][0][:, 1:].cpu().numpy() + .5) / 64 - .5
        self.assertEqual(one_place.share_same(before, slab_points + .9 / 64), 1, "less than a cell further")
        self.assertLess(one_place.share_same(before, slab_points[slab_points[:, 0] < 0]), .6, "half is missing")
        self.assertLess(one_place.share_same(before, [*slab_points, *(slab_points + [0, 0, .5])]), .6, "something extra")
        self.assertEqual(set(after[0].unique().tolist()), {1., 5.})

        pipeline.run(7.)
        self.assertEqual(len(after), 4, "nothing stays hooked in")

    def test_the_place_follows_what_was_drawn_past_the_mark_but_not_changes_elsewhere(self):
        def picture(*boxes):
            pixels = np.zeros((256, 256, 4), np.uint8)
            for left, top, right, bottom in ((100, 100, 156, 156), *boxes):
                pixels[top:bottom, left:right] = 255
            return Image.fromarray(pixels)

        def look(points, width):  # from the front, a picture as wide as the unit cube
            return torch.stack([points[:, 0] + .5, .5 - points[:, 2]], 1) * width, points[:, 1]
        look.toward = torch.tensor([0, -1., 0], device=one_place.DEVICE)
        marks = [[0, 0, .2, .1]]
        wall = one_place.cells(256)[:, 128] * torch.tensor([1, 0, 1], device=one_place.DEVICE)
        wall = wall.reshape(-1, 3)
        facing = torch.tensor([[0, -1., 0]], device=one_place.DEVICE).expand(len(wall), 3)
        place = one_place.place_of(marks)
        middles = one_place.cells(one_place.FINE)
        # A spike past the mark, one that goes on for much longer than the mark is big, and a change far from it.
        after = one_place.reached(marks, look, picture(), picture((124, 40, 132, 100), (124, 0, 132, 40), (10, 200, 60, 250)), wall + 9, facing)
        self.assertTrue(after[place].all())
        # On the front of a body, its back is left alone.
        body = one_place.reached(marks, look, picture(), picture(), wall, facing)
        self.assertTrue(body[place & (middles[..., 1] < .05)].all())
        self.assertLess(float(middles[body][:, 1].max()), .05)
        # A mark behind the body reaches no further than its ball, whatever is drawn in front.
        behind = one_place.reached([[0, .3, .2, .1]], look, picture(), picture((124, 40, 132, 100)), wall, facing)
        self.assertTrue(torch.equal(behind, one_place.place_of([[0, .3, .2, .1]])))
        middles = middles[after & ~place]
        self.assertAlmostEqual(float(middles[:, 2].max()), .4, delta=.02)
        self.assertLess(float(middles[:, 0].abs().max()), .11)
        self.assertLess(float(middles[:, 1].abs().max()), .11)

    def test_a_spot_is_rendered_from_the_side_it_is_on(self):
        ball = torch.nn.functional.normalize(torch.randn(500_000, 3, generator=torch.Generator().manual_seed(0)), dim=1).to(one_place.DEVICE)
        part = ball[:50_000]
        for side in ([0, 1, 0], [1, 0, 0], [0, 0, 1]):
            side = torch.tensor(side, dtype=torch.float32, device=one_place.DEVICE)
            for straight, least, most in ((True, .9, 1.01), (False, .6, .95)):
                view = side_view.best_view(part * .4, part, part @ side > .95, straight)
                facing = float(-side_view.axes(view, one_place.DEVICE)[2] @ side)
                self.assertTrue(least < facing < most, facing)
        shell = torch.cat([ball * .4, ball * .2])
        inside = torch.arange(len(shell), device=one_place.DEVICE) >= len(ball)
        self.assertIsNone(side_view.best_view(shell, torch.cat([ball, ball]), inside))

    def test_a_changed_picture_keeps_the_frame_of_the_one_before(self):
        def picture(right):
            pixels = np.zeros((200, 200, 4), np.uint8)
            pixels[40:141, 50:right] = 255
            return Image.fromarray(pixels)
        frame = one_place.frame_of(picture(101))
        np.testing.assert_allclose(frame, np.array([25, 40, 100]) / 200)
        before, after = (np.asarray(one_place.framed(picture(right), frame)) > 0 for right in (101, 120))
        self.assertEqual(before.shape, (100, 100, 3))
        np.testing.assert_array_equal(before[:, :76], after[:, :76])


if __name__ == "__main__":
    unittest.main()
