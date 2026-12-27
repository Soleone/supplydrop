"""Run with MESH_MODELS set and PYTHONPATH=$MESH_MODELS/trellis2/TRELLIS.2: $MESH_MODELS/trellis2/env/bin/python test/mesh_encoding_test.py.
Importing TRELLIS takes a GPU."""
from pathlib import Path
import sys
import unittest

import torch
from trellis2.modules.sparse import SparseTensor

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
import encoding


class EncodingTest(unittest.TestCase):
    def test_a_mesh_too_big_for_one_go_comes_out_the_same_in_slices(self):
        x, y = torch.meshgrid(torch.arange(1024), torch.arange(0, 1024, 8), indexing="ij")
        coords = torch.stack([torch.zeros_like(x), x, y, (x + y) // 2], -1).reshape(-1, 4).int()
        values = torch.arange(len(coords), dtype=torch.float32)[:, None] % 97
        sizes = []

        def encode(cells, doubled):
            sizes.append(len(cells.coords))
            blocks = torch.cat([cells.coords[:, :1], cells.coords[:, 1:] // 16], 1)
            made, at = torch.unique(blocks, dim=0, return_inverse=True)
            return SparseTensor(feats=torch.zeros(len(made), 1).index_add_(0, at, doubled.feats), coords=made)

        whole = encoding.in_slices(encode, coords, values, values * 2)
        self.assertEqual(sizes, [len(coords)])
        encoding.MOST_CELLS = len(coords) // 3
        sliced = encoding.in_slices(encode, coords, values, values * 2)
        self.assertGreater(len(sizes), 3)
        self.assertLess(max(sizes[1:]), encoding.MOST_CELLS)
        for one, other in zip(whole, sliced):
            self.assertTrue(torch.equal(one, other))


if __name__ == "__main__":
    unittest.main()
