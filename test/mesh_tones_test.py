"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_tones_test.py. Needs only numpy."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
from glow import from_hex, palette, standout
from tones import CELLS, average, from_oklab, matching, oklab, seen_from

GREEN, WHITE = [.45, .5, .35], [.85, .85, .8]


class TonesTest(unittest.TestCase):
    def test_round_trip(self):
        colors = np.random.default_rng(0).random((1000, 3))
        np.testing.assert_allclose(from_oklab(oklab(colors)), colors, atol=1e-6)

    def test_colors_follow_the_picture_also_where_it_cannot_see(self):
        points = np.random.default_rng(0).normal(size=(200_000, 3))
        points /= np.linalg.norm(points, axis=1)[:, None]
        cap = points[:, 2] > .3
        # The mesh came out as a dark orange ball with a grey cap; the picture is green with a white one.
        mesh = np.where(cap[:, None], [.5, .5, .5], [.4, .25, .1])
        y, x = 1 - np.mgrid[:400, :400] / 199.5
        x = -x
        picture = np.dstack([np.where((y > .3)[..., None], WHITE, GREEN), x * x + y * y <= 1])
        fixed = matching(points, mesh, picture)(mesh, points)
        behind = points[:, 1] > .5
        for part, color in ((cap & behind, WHITE), (~cap & behind, GREEN)):
            self.assertLess(np.abs(fixed[part].mean(0) - color).max(), .06)

    def test_fur_as_bright_as_a_skull_gets_as_dark_as_it_was_drawn(self):
        points = np.random.default_rng(0).uniform(-1, 1, (200_000, 3)) * [1, .3, .6]
        points = points[(points[:, 0] < .6) | (points[:, 2] > 0)]  # a head held high
        skull, fur = points[:, 0] > .6, points[:, 0] < -.4
        bone, coal, hide = [.85, .85, .83], [.35, .36, .38], [.45, .3, .2]
        mesh = np.where((skull | fur)[:, None], bone, hide)
        z, x = 1 - np.mgrid[:240, :400][..., None] / 199.5
        x = -x
        picture = np.dstack([np.where(x > .6, bone, np.where(x < -.4, coal, hide)), (x < .6) | (z > .4)])
        fixed = matching(points, mesh, picture)(mesh, points)
        behind = points[:, 1] > .2
        self.assertLess(fixed[fur & behind & (points[:, 0] < -.5)].mean(), .5)
        self.assertGreater(fixed[skull & behind & (points[:, 0] > .7)].mean(), .7)

    def test_a_mesh_that_faces_away_lines_up_with_its_picture(self):
        points = np.random.default_rng(0).uniform(-1, 1, (200_000, 3)) * [.3, 1, .4]
        points = points[(points[:, 1] < 0) | (points[:, 2] > 0)]
        head = points[:, 1] > .5
        # The mesh came out dark blue with a purple head; the picture shows it from behind, close up, green with a white one.
        mesh = np.where(head[:, None], [.6, .4, .6], [.2, .2, .4])
        cells, depth, _ = seen_from(points / 2, 2.4, .25, .4)
        near = np.full(CELLS ** 2, np.inf)
        np.minimum.at(near, cells, depth)
        front = depth < near[cells] + .02
        shown, has = average(cells[front], np.where(head[:, None], WHITE, GREEN)[front])
        picture = np.dstack([shown.reshape(CELLS, CELLS, 3), has.reshape(CELLS, CELLS)])
        fixed = matching(points, mesh, picture)(mesh, points)
        for part, color in ((head, WHITE), (~head, GREEN)):
            self.assertLess(np.abs(fixed[part].mean(0) - color).max(), .08)

    def test_thin_stripes_keep_their_color_where_they_do_not_quite_line_up(self):
        points = np.random.default_rng(0).uniform(-1, 1, (200_000, 3)) * [1, .3, .6]
        green, yellow = [.2, .45, .2], [.85, .65, .1]
        stripe = points[:, 0] % .2 < .06
        mesh = np.where(stripe[:, None], yellow, green)
        z, x = 1 - np.mgrid[:240, :400] / 199.5
        picture = np.dstack([np.where(((-x + .035 * np.sign(np.sin(16 * -x))) % .2 < .06)[..., None], yellow, green), np.ones_like(x)])
        fixed = matching(points, mesh, picture)(mesh, points)
        red, green, _ = fixed[stripe].mean(0)
        self.assertGreater(red, green + .1)  # else they are lime

    def test_a_picture_from_another_side_only_sets_the_overall_look(self):
        points = np.random.default_rng(0).uniform(-1, 1, (100_000, 3)) * [1, .1, .1]
        mesh = np.where(points[:, :1] > 0, [.5, .3, .3], [.3, .3, .5])
        picture = np.zeros((400, 400, 4))
        picture[:, 180:220] = [.8, .8, .8, 1]
        fixed = matching(points, mesh, picture)(mesh, points)
        self.assertGreater(fixed.mean(), mesh.mean() + .1)
        self.assertGreater(fixed[points[:, 0] > 0][0, 0], fixed[points[:, 0] > 0][0, 2])

    def test_a_picture_with_more_grey_in_view_does_not_wash_out_the_rest(self):
        points = np.random.default_rng(0).uniform(-1, 1, (100_000, 3)) * [1, .1, .1]
        orange, grey = [.8, .4, .1], [.4, .4, .4]
        mesh = np.where(points[:, :1] > -.6, orange, grey)
        picture = np.zeros((400, 400, 4))
        picture[:, 180:220] = [*grey, 1]
        picture[:80, 180:220] = [*orange, 1]
        fixed = oklab(matching(points, mesh, picture)(mesh, points))
        self.assertGreater(np.quantile(np.hypot(*fixed[:, 1:].T), .9), .9 * np.hypot(*oklab(np.array(orange))[1:]))

    def test_glowing_eyes_are_a_color_to_choose_but_bright_bone_is_not(self):
        armor = np.random.default_rng(0).normal([.4, .35, .3], .04, (1_000_000, 3))
        self.assertEqual(standout(armor, palette(armor)), [])
        armor[:300] = [.9, .85, .75]
        self.assertEqual(standout(armor, palette(armor)), [])
        armor[300:330] = [1, .6, .15]
        [color] = standout(armor, palette(armor))
        np.testing.assert_allclose(from_hex(color), [1, .6, .15], atol=.02)


if __name__ == "__main__":
    unittest.main()
