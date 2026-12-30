"""Run in the TRELLIS environment on the CPU."""
from pathlib import Path
import sys
import unittest

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
from full_color import read, see_through


class GridTest(unittest.TestCase):
    def test_sparse_gaps_use_coarser_colors_without_mixing_axes(self):
        # The first two cells share a parent. A missing point nearby gets their average.
        grid = dict(coords=np.uint16([[31, 21, 13], [1, 1, 1], [30, 20, 12]]),
                    values=np.uint8([[255, 0, 0, 60, 90], [0, 255, 0, 70, 10], [0, 0, 255, 60, 90]]))
        points = torch.tensor([[28.5, 20.5, 12.5], [1.5, 1.5, 1.5], [31., 21., 13.]])
        colors = read(grid, points)
        expected = torch.tensor([[.5, 0, .5, 60/255, 90/255, 1], [0, 1, 0, 70/255, 10/255, 1],
                                 [.5, 0, .5, 60/255, 90/255, 1]])
        torch.testing.assert_close(colors, expected)

    def test_glass_follows_mesh_coordinates_and_opaque_grids_stay_solid(self):
        points = torch.tensor([[0., 0, 0], [1., 0, 0]])
        matrix = np.diag([8., 8., 8., 1.])
        matrix[:3, 3] = .5
        grid = dict(coords=np.uint16([[8, 0, 0], [0, 0, 0]]), to_grid=matrix,
                    values=np.uint8([[20, 30, 40, 10, 20, 127], [40, 50, 60, 10, 50, 255]]))
        self.assertEqual(see_through(grid, points).tolist(), [False, True])
        grid["values"][0, 5] = 204
        self.assertFalse(see_through(grid, points).any())
        grid["values"] = grid["values"][:, :5]
        self.assertFalse(see_through(grid, points).any())


if __name__ == "__main__":
    unittest.main()
