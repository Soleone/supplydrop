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
    new = Image.new("RGB", (1024, 1024), "black")
    size = box[2] - box[0]
    new.paste("white", tuple(round((edge - start) * 1024 / size) + grow for edge, start, grow in
                             ((left, box[0], -40), (top, box[1], -40), (right, box[0], 40), (bottom, box[1], 40))))
    after = np.asarray(put_back(picture, new, box)).astype(int)
    assert (after[top:bottom, left:right] > 250).all(), "all of the marked part is new, also at the edge of the picture"
    outside = np.ones((400, 400), bool)
    outside[box[1]:box[3], box[0]:box[2]] = False
    assert (after == np.asarray(picture))[outside].all(), "nothing else changes"

grey = Image.new("RGB", (400, 400), (200, 200, 200))
drawn = Image.new("RGB", (1024, 1024), (185, 185, 186))
drawn.paste((40, 60, 30), (400, 400, 600, 600))
after = np.asarray(put_back(grey, drawn, (100, 100, 200, 200)))
assert (after[110:130, 90:210] == 200).all(), "a backdrop that was drawn darker doesn't show"
assert (after[150, 150] == (40, 60, 30)).all(), "what was drawn keeps its colors"
print("ok")
