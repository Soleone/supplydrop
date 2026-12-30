"""Run in the TRELLIS environment. Only the camera is simulated."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
import underside


class UndersideTest(unittest.TestCase):
    def test_paint_changes_bottom_material_and_preserves_opacity(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "box.ply"
            box = trimesh.creation.box()
            box.visual.vertex_colors = [120, 80, 45, 255]
            box.export(path)
            path.with_suffix(".json").write_text("{}")
            material = path.with_suffix(".material.npy")
            np.save(material, np.tile(np.uint8([180, 0]), (8, 1)))
            picture = path.with_suffix(".png")
            Image.new("RGB", (2, 2), "grey").save(picture)
            # One sample per corner, looking up at the flat bottom.
            def pixels(points):
                return tuple((points[:, :2] > 0).astype(int).T)

            bottom = np.flatnonzero(box.face_normals[:, 2] < 0)[0]
            camera = pixels, np.full((2, 2), bottom), np.full((2, 2), -.5)
            grid = path.with_suffix(".grid.npz")
            coords = (box.vertices + .5).astype(np.uint16)
            to_grid = np.eye(4)
            to_grid[:3, 3] = 1
            for channels in (6, 5):
                with self.subTest(channels=channels), patch.object(underside, "from_below", return_value=camera):
                    values = np.tile(np.uint8([90, 80, 70, 30, 220, 127][:channels]), (8, 1))
                    np.savez(grid, values=values, coords=coords, to_grid=to_grid)
                    with np.errstate(invalid="raise", divide="raise"):
                        underside.paint(path, picture)
                    painted = np.load(grid)["values"]
                    np.testing.assert_array_equal(painted[:, 5:], values[:, 5:])
                    np.testing.assert_array_equal(painted[coords[:, 2] == 1], values[coords[:, 2] == 1])
                    self.assertTrue((painted[coords[:, 2] == 0, 4] < 220).all())
                    self.assertGreater(painted[:, :3].min(), 0)
                    notes = json.loads(path.with_suffix(".json").read_text())
                    self.assertEqual(notes["grid_sha256"], sha256(grid.read_bytes()).hexdigest())


if __name__ == "__main__":
    unittest.main()
