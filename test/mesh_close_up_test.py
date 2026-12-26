"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_close_up_test.py. Needs no GPU."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mesh"))
from close_up import close_up, put_back

rng = np.random.default_rng(0)
picture = Image.fromarray(rng.integers(0, 200, (400, 400, 3), np.uint8))
for (left, top, right, bottom), wanted in (((180, 100, 240, 160), (165, 85, 255, 175)), ((0, 350, 40, 400), (0, 325, 75, 400))):
    pixels = np.asarray(picture).copy()
    pixels[top:bottom, left:right, 0] = 255
    crop, box = close_up(picture, Image.fromarray(pixels))
    assert crop.size == (1024, 1024) and box == wanted, box
    after = np.asarray(put_back(picture, Image.new("RGB", (1024, 1024), "white"), box)).astype(int)
    assert (after[top:bottom, left:right] == 255).all(), "all of the marked part is new, also at the edge of the picture"
    outside = np.ones((400, 400), bool)
    outside[box[1]:box[3], box[0]:box[2]] = False
    assert (after == np.asarray(picture))[outside].all(), "nothing else changes"
print("ok")
