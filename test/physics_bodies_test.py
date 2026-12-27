"""Which bones of a generated body get a physics body, and the shapes fitted to them."""
import importlib.util
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


def tube(start, end, radius, flat=1):
    """Points on a tube along X from start to end, squashed to flat of its height."""
    return [(start + (end - start) * i / 30, radius * math.cos(a), radius * flat * math.sin(a))
            for i in range(31) for a in (k * math.pi / 8 for k in range(16))]


class PhysicsBodiesTest(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parents[1] / 'unreal/physics_bodies.py'
        spec = importlib.util.spec_from_file_location('physics_bodies', path)
        self.bodies = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, unreal=object()):
            spec.loader.exec_module(self.bodies)

    def test_a_limb_gets_a_capsule_and_a_wing_a_box(self):
        # Turned away from every axis.
        c = s = math.sqrt(.5)
        limb = [(c * x - s * y + 7, s * x + c * y, z) for x, y, z in tube(0, 100, 10)]
        middle, (along, *_), size = self.bodies.fitted_shape(limb, 1)
        self.assertAlmostEqual(abs(along[0] * c + along[1] * s), 1, places=3)
        self.assertAlmostEqual(size['radius'], 10, delta=1)
        self.assertAlmostEqual(size['length'] + 2 * size['radius'], 100, delta=10)
        for got, want in zip(middle, (50 * c + 7, 50 * s, 0)):
            self.assertAlmostEqual(got, want, delta=1)
        _, _, size = self.bodies.fitted_shape(tube(0, 100, 30, flat=.05), 4)
        self.assertEqual(size['box'][2], 4)

    def test_small_and_twisting_bones_join_the_bone_above_and_both_sides_agree(self):
        parents = {'pelvis': None, 'thigh_l': 'pelvis', 'thigh_twist_l': 'thigh_l', 'toe_l': 'thigh_l', 'thigh_r': 'pelvis', 'toe_r': 'thigh_r', 'finger': 'pelvis'}
        points = {'pelvis': tube(0, 40, 15), 'thigh_l': tube(40, 60, 8), 'thigh_twist_l': tube(60, 80, 8), 'toe_l': tube(80, 90, 3),
                  # Just under the limit, unlike the left one.
                  'thigh_r': tube(40, 80, 8), 'toe_r': tube(80, 88, 3), 'finger': tube(0, 2, 1)}
        kept = self.bodies.bones_with_bodies(points, parents, 12)
        self.assertEqual(set(kept), {'pelvis', 'thigh_l', 'toe_l', 'thigh_r', 'toe_r'})
        self.assertEqual(len(kept['thigh_l']), len(points['thigh_l']) + len(points['thigh_twist_l']))
        self.assertEqual(sum(map(len, kept.values())), sum(map(len, points.values())))
        self.assertEqual(self.bodies.nearest_above('toe_l', parents, {'pelvis'}), 'pelvis')

    def test_a_long_snake_stays_within_the_most_bodies(self):
        names = [f'Body{i}' for i in range(60)]
        parents = dict(zip(names, [None, *names]))
        points = {n: tube(i * 10, i * 10 + 10, 5) for i, n in enumerate(names)}
        kept = self.bodies.bones_with_bodies(points, parents, 1)
        self.assertLessEqual(len(kept), self.bodies.MOST_BODIES)
        self.assertGreater(len(kept), 5)


if __name__ == '__main__':
    unittest.main()
