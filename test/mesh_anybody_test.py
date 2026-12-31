"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_anybody_test.py."""
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh/creature'))
from act import Mover
from anatomy import Anatomy
from gape import mouth
from skeleton import skeleton


def tube(a, b, r, n=16):
    """A closed tube with round ends."""
    a, b = np.array(a, float), np.array(b, float)
    way = (b - a) / np.linalg.norm(b - a)
    side = np.cross(way, [0.3, 0.9, 0.1])
    side /= np.linalg.norm(side)
    turn = np.linspace(0, 2 * np.pi, n, endpoint=False)
    ring = np.outer(np.cos(turn), side) + np.outer(np.sin(turn), np.cross(way, side))
    bow = np.linspace(-np.pi / 2, np.pi / 2, 10)
    rows = [(a if t < 0 else b) + r * (np.sin(t) * way + np.cos(t) * ring) for t in bow]
    v = np.concatenate(rows)
    f = [t for i in range(len(rows) - 1) for j in range(n) for k in [(j + 1) % n]
         for t in ((i * n + j, i * n + k, i * n + n + k), (i * n + j, i * n + n + k, i * n + n + j))]
    return v, np.array(f)


def creature(*tubes):
    v, f, n = [], [], 0
    for one in tubes:
        a, b = tube(*one)
        v.append(a)
        f.append(b + n)
        n += len(a)
    return np.concatenate(v), np.concatenate(f)


def legs(places, high=.5):
    return [((x * .5, y, high), (x, y, .05), .05) for x, y in places]


def rigged(v, f):
    joints, parents, skin, feet, sockets = skeleton(v, f)
    return Anatomy(v, joints, parents.tolist(), skin, feet, sockets)


body, head, tail = ((0, -.4, .55), (0, .4, .55), .15), ((0, -.4, .6), (0, -.75, .8), .1), ((0, .4, .55), (0, .95, .7), .05)
for places in ([(-.2, 0), (.2, 0)],
               [(-.25, -.35), (.25, -.35), (.02, .35)],
               [(x, y) for x in (-.25, .25) for y in (-.4, .4)],
               [(x, y) for x in (-.3, .3) for y in (-.4, 0, .4)]):
    a = rigged(*creature(body, head, tail, *legs(places)))
    assert len(a.legs) == len(places), (places, str(a))
    # The front is -Y, so the head lies there and the tail doesn't.
    kinds = {part.kind: a.at[part.joints[-1], 1] for part in a.parts}
    assert kinds['head'] < -.5 and kinds['tail'] > .7, kinds
    assert abs(a.w.sum(1) - 1).max() < 1e-6
    clips = Mover(a, 'walks').deliver()
    assert set(clips) == {'Idle', 'Walk', 'Run', 'Attack', 'Threat', 'Hit', 'Death'}
    for name in ('Idle', 'Walk', 'Run'):
        A, P, speed, miss, loops = clips[name]
        assert loops and np.allclose(P[0], P[-1]), name
        # Every foot reaches its place, and none goes through the ground.
        assert miss < .01 and P[..., 2].min() > -.02, (places, name, miss, P[..., 2].min())
    assert clips['Run'][2] > clips['Walk'][2] > 0

# Without legs it crawls or swims, and an arm is not taken for a leg.
snake = rigged(*creature(((0, -.9, .1), (0, .9, .1), .1)))
assert not snake.legs and 'Crawl' in Mover(snake).deliver()
assert 'Swim' in Mover(rigged(*creature(((0, -.5, .5), (0, .5, .5), .2), ((-.7, 0, .5), (.7, 0, .5), .04))), 'swims').deliver()
person = rigged(*creature(((0, 0, .8), (0, 0, 1.3), .15), ((0, 0, 1.4), (0, 0, 1.65), .1), ((-.6, 0, 1.2), (.6, 0, 1.2), .05), *legs([(-.2, 0), (.2, 0)], .8)))
assert len(person.legs) == 2 and sum(part.kind == 'limb' for part in person.parts) == 2, str(person)


def snout(open_):
    """A round head with two jaws this many degrees apart, or with none."""
    a = np.radians(open_ / 2)
    return creature(((0, 0, .5), (0, .8, .5), .2), *(((0, 0, .5 + s * .1), (0, -.4 * np.cos(a), .5 + s * (.1 + .4 * np.sin(a))), .1) for s in (-1, 1))) if open_ else creature(((0, -.4, .5), (0, .8, .5), .2))


# A mouth is found where one was modelled open, and its lower jaw is what lies below it.
front = np.array([0, -1.0, 0])
v, f = snout(30)
found = mouth(v, f, np.array([0, -.45, .5]), front)
assert 20 < found['open'] < 60 and abs(found['yaw']) < 5, found['open']
tips = v[:, 1] < -.4
assert found['jaw'][tips & (v[:, 2] < .4)].min() > .9 and found['jaw'][tips & (v[:, 2] > .6)].max() < .1
assert mouth(*snout(0), np.array([0, -.6, .5]), front) is None
wide = mouth(*snout(50), np.array([0, -.45, .5]), front)
assert wide is not None and 40 < wide['open'] <= 54, wide

# Wings of any bones beat, and the body between them hardly moves. A flyer with legs can also walk, take off and land.
flyer = rigged(*creature(((0, -.4, .55), (0, .4, .55), .12), ((0, -.4, .6), (0, -.7, .7), .09), *(((s * .1, 0, .6), (s * .9, .1 * k, .75), .03) for s in (-1, 1) for k in (-1, 1)), *legs([(-.12, 0), (.12, 0)])))
fclips = Mover(flyer, 'flies').deliver()
assert {'Idle', 'Walk', 'Run', 'Hover', 'Fly', 'Dash', 'TakeOff', 'Land', 'Attack', 'Threat', 'Hit', 'Death'} == set(fclips)
A, P, speed, _, loops = fclips['Fly']
tips, middle = abs(flyer.v[:, 0]) > .8, abs(flyer.v[:, 0]) < .08
assert loops and speed > 0 and np.allclose(P[0], P[-1])
assert np.ptp(P[:, tips, 2], axis=0).min() > .5 and np.ptp(P[:, middle, 2], axis=0).max() < .35
assert fclips['Walk'][3] < .01 and fclips['Walk'][1][..., 2].min() > -.02

# One without legs never lands.
kite = rigged(*creature(((0, -.4, .55), (0, .4, .55), .12), ((0, -.4, .6), (0, -.7, .7), .09), *(((s * .1, 0, .6), (s * .9, .1 * k, .75), .03) for s in (-1, 1) for k in (-1, 1))))
kclips = Mover(kite, 'flies').deliver()
assert not kite.legs and set(kclips) == {'Idle', 'Fly', 'Dash', 'Attack', 'Threat', 'Hit', 'Death'}

# The report on the kept creatures sees a loop that doesn't close, a pose in the ground and a stretched edge.
from mesh_creature_corpus import check, measure
v, f = creature(body, head, tail, *legs([(x, y) for x in (-.25, .25) for y in (-.4, .4)]))
beast = rigged(v, f)
mover = Mover(beast, 'walks')
walk, skin, *_ = mover.deliver()['Walk']
rig = SimpleNamespace(names=[str(i) for i in range(len(beast.par))], v=beast.v, f=f, w=beast.w)


def broken(P):
    say = lambda P: {'toy': dict(way='walks', clips={'Walk': measure(rig, walk, P, True) | dict(loops=True, miss=0)})}
    return ' '.join(check(say(P), say(skin), 'M0'))


assert broken(skin) == ''
open_, sunk, pulled = skin.copy(), skin.copy(), skin.copy()
open_[-1] += [0, 0, .001]
sunk[5] -= [0, 0, .05]
pulled[5, ::20] += [0, 0, .06]
assert 'does not close' in broken(open_) and 'into the ground' in broken(sunk) and 'stretches' in broken(pulled)
