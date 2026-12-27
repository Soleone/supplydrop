"""The kinematics run without Blender so the normal suite can sample complete gestures."""
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh/creature'))
from tendril import arm, body, clips


class TentacleTest(unittest.TestCase):
    def test_all_loops_close_even_for_the_last_arm(self):
        for form, count in [('octopus', 8), ('jellyfish', 10), ('eldritch', 1), ('ground', 1), ('ceiling', 1), ('tail', 1)]:
            for move in clips(form):
                if move in ('Emerge', 'Retract'):
                    continue
                for i in range(count):
                    for s in (0, .25, .5, .75, 1):
                        start, end = [arm(form, i, count, s, move, t, 1.8) for t in (0, 1)]
                        for a, b in zip(start, end):
                            self.assertAlmostEqual(a, b, msg=f'{form} {move} arm {i}')
                for a, b in zip(body(form, move, 0), body(form, move, 1)):
                    self.assertAlmostEqual(a, b)

    def test_anchors_are_mirrored_and_only_spawn_moves_the_socket(self):
        for move in clips('ground'):
            for t in (0, .35, .7, 1):
                for s in (0, .4, 1):
                    yaw, pitch, roll, length = arm('ground', 0, 1, s, move, t, 1.45)
                    self.assertEqual(arm('ceiling', 0, 1, s, move, t, 1.45), (yaw, -pitch, -roll, length))
                    if s == 0:
                        self.assertAlmostEqual(pitch, math.pi/2)
                if move not in ('Emerge', 'Retract'):
                    self.assertEqual(body('ground', move, t)[0], 0)
        for form, sign in [('ground', -1), ('ceiling', 1)]:
            self.assertGreater(sign * body(form, 'Emerge', 0)[0], 1)
            self.assertEqual(body(form, 'Emerge', 1), body(form, 'Retract', 0))
            self.assertEqual(body(form, 'Emerge', 0), body(form, 'Retract', 1))

    def test_tail_attachment_keeps_its_origin_orientation_and_radius(self):
        for move, frames in clips('tail').items():
            for frame in range(frames + 1):
                t = frame / frames
                self.assertEqual(body('tail', move, t), (0, 1))
                self.assertEqual(arm('tail', 0, 1, 0, move, t, 1.8), (math.pi, 0, 0, 1))

    def test_reach_travels_down_one_arm_and_the_others_brace(self):
        def length(i, s, t):
            return arm('octopus', i, 8, s, 'Reach', t, 1.6)[3]
        self.assertGreater(length(0, .25, .22), length(0, 1, .22))
        self.assertAlmostEqual(length(0, 1, .5), 1.6)
        self.assertLess(length(1, 1, .5), 1)
