"""Run with blender -b --python-exit-code 1 -P test/creature_ground_test.py."""
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

creature = Path(__file__).resolve().parents[1] / 'mesh/creature'
sys.path.insert(0, str(creature))
import clips
import plant

# A tail that curves out past the thighs must still follow the tail bones.
with TemporaryDirectory() as tmp:
    folder = Path(tmp)
    v = plant.F['v'].astype(float)
    v[:, 0] += np.maximum(v[:, 1] - 0.45, 0) * 0.75
    # Subdivide the coarse cage so the weight smoothing leaves a rigid core.
    a, b, c = plant.F['f'].T
    ab, bc, ca = np.arange(len(v), len(v) + 3 * len(a)).reshape(3, -1)
    v = np.vstack([v, (v[a] + v[b]) / 2, (v[b] + v[c]) / 2, (v[c] + v[a]) / 2])
    faces = np.vstack([np.c_[a, ab, ca], np.c_[ab, b, bc], np.c_[ca, bc, c], np.c_[ab, bc, ca]])
    np.savez(folder / 'shape.npz', v=v, f=faces)
    sys.argv = ['blender', '--', tmp, 'paws']
    runpy.run_path(str(creature / 'rig.py'))
    rig = dict(np.load(folder / 'rigged.npz'))
    plant.main(folder, False)
    base = np.load(folder / 'Idle.npz')['M'][0]

    # No attempt passes. A 1 mm slide beats sinking 2 cm or missing a planted foot by 1 cm.
    def difficult(d, clip, stand, drop, paws, hooves, calm):
        M = np.stack([base, base])
        if drop == 0:
            M[:, :, 2, 3] -= 0.02
        elif drop == 0.02:
            M[1, :, 0, 3] += 0.001
        on = {p: np.ones(2, bool) for p in paws}
        return M, on, 0, 10 if drop not in (0, 0.02) else 0

    with patch.object(plant, 'planted', difficult):
        plant.main(folder, False)
    chosen = np.load(folder / 'Walk.npz')['P']
    assert chosen[..., 2].min() > -0.004
    np.testing.assert_allclose(chosen[1, :, 0] - chosen[0, :, 0], 0.001, atol=1e-8)

below, parts = clips.anatomy(rig)
assert v[:, 1].argmax() in parts[4]
M, P, _ = clips.make(clips.CLIPS['Rear'], base, rig, below, parts, False)
assert P[..., 2].min() > -0.001
for foot in ('HL', 'HR'):
    paw = plant.LEGS[foot][-1]
    assert np.max(abs(M[:, paw, :3, 3] - base[paw, :3, 3])) < 0.001

# During the transition to flight, a foot can be asked to go below its stance.
launch = dict(end=2, HL={0: (0, 0, 0), 1: (0, -0.04, -0.03), 2: (0, 0, 0.2)})
M, P, _ = clips.make(launch, base, rig, below, parts, False)
sole = plant.paw(rig, 'skin_', plant.LEGS['HL'][-1])
assert abs(P[1, sole, 2].min()) < 0.001
np.testing.assert_allclose(P[1, sole], P[0, sole], atol=1e-6)
assert P[2, sole, 2].min() > 0.05
