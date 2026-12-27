"""Needs Blender but no GPU: MESH_MODELS=... $MESH_MODELS/trellis2/env/bin/python test/mesh_open_lid_test.py"""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image
import trimesh

SEAM = .6


def ring(z, x, y, steps=12):
    line = np.linspace(-1, 1, steps, endpoint=False)
    around = np.concatenate([np.c_[line, 0 * line - 1], np.c_[0 * line + 1, line], np.c_[-line, 0 * line + 1], np.c_[0 * line - 1, -line]])
    return np.c_[around * [x, y], np.full(len(around), z)]


def closed_chest(color):
    """A closed chest 0.6 high whose lid sticks out 1 cm, with a lock on its +X side."""
    rings = [ring(0, .3, .45), ring(.18, .3, .45), ring(SEAM * .6, .3, .45), ring(SEAM * .6, .31, .46), ring(.5, .31, .46), ring(.6, .2, .46)]
    n = len(rings[0])
    points = np.concatenate([*rings, [[0, 0, 0], [0, 0, .6]]])
    faces = [[a + i * n, (a + 1) % n + i * n, k] for i in range(len(rings) - 1) for a in range(n) for k in ((a + 1) % n + (i + 1) * n,)]
    faces += [[a + i * n, (a + 1) % n + (i + 1) * n, a + (i + 1) * n] for i in range(len(rings) - 1) for a in range(n)]
    faces += [[(a + 1) % n, a, len(points) - 2] for a in range(n)] + [[a + 5 * n, (a + 1) % n + 5 * n, len(points) - 1] for a in range(n)]
    lock = trimesh.creation.box([.06, .08, .1], trimesh.transformations.translation_matrix([.31, 0, SEAM * .6]))
    mesh = trimesh.util.concatenate([trimesh.Trimesh(points, faces, process=False), lock])
    mesh.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))  # GLB is Y up
    noise = np.random.default_rng(1).integers(-8, 8, (64, 64, 1))
    material = trimesh.visual.material.PBRMaterial(
        baseColorTexture=Image.fromarray((np.array(color) + noise).clip(0, 255).astype(np.uint8)),
        metallicRoughnessTexture=Image.new("RGB", (64, 64), (255, 180, 0)),
        normalTexture=Image.new("RGB", (64, 64), (128, 128, 255)))
    uv = (mesh.vertices[:, [0, 1]] + mesh.vertices[:, [2, 2]] + 1) / 3
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=material)
    return mesh


class OpenLidTest(unittest.TestCase):
    def open(self, root, name, color, *options):
        closed_chest(color).export(root / f"{name}.glb")
        subprocess.run([Path(os.environ["MESH_MODELS"]) / "blender", "-b", "--python-exit-code", "1", "--python",
                        Path(__file__).resolve().parents[1] / "mesh" / "open_lid.py", "--", root / f"{name}.glb", root, *options],
                       check=True, stdout=subprocess.DEVNULL)
        return json.loads((root / f"{name}-open.json").read_text()), trimesh.load(root / f"{name}-open.glb")

    def test_a_closed_chest_opens_and_a_new_skin_opens_the_same(self):
        with TemporaryDirectory() as temp:
            facts, scene = self.open(Path(temp), "oak", [130, 85, 50])
            self.assertAlmostEqual(facts["seam_share"], SEAM, delta=.02)
            self.assertEqual(facts["front"], "x")
            self.assertLess(facts["crossing"]["depth"], .001)
            # Closed it is as large as before, without the lock behind the hinge, and each part is solid.
            np.testing.assert_allclose(sorted(scene.extents), [.6, .62 + .03, .92], atol=.011)
            for name in ("body", "lid"):
                shells = [g for key, g in scene.geometry.items() if name in key]
                part = trimesh.util.concatenate([trimesh.Trimesh(g.vertices, g.faces) for g in shells])
                part.merge_vertices()
                self.assertTrue(part.is_watertight, name)
            # A hand reaches in: nothing collides within the inside, and the lid is hollow too.
            low, high = np.array(facts["inside"]["low"]), np.array(facts["inside"]["high"])
            self.assertGreater(min(high - low), .3)
            hulls = [trimesh.convex.convex_hull(h) for part in facts["parts"].values() for h in part["hulls"]]
            middle = [(low + high) / 2, [0, 0, high[2] + .05]]
            self.assertFalse(any(hull.contains(middle).any() for hull in hulls))
            for grip in facts["grips"]:
                self.assertLess(grip["point"][1], low[1])
                self.assertAlmostEqual(grip["point"][2], facts["hinge"]["point"][2])

            other, _ = self.open(Path(temp), "iron", [70, 75, 90])
            for key in ("hinge", "inside", "grips", "parts", "size"):
                self.assertEqual(facts[key], other[key], key)

    def test_a_seam_through_the_flat_top_is_refused(self):
        with TemporaryDirectory() as temp, self.assertRaises(subprocess.CalledProcessError):
            self.open(Path(temp), "flat", [130, 85, 50], "--seam", ".97")


if __name__ == "__main__":
    unittest.main()
