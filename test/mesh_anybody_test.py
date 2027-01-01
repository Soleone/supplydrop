"""Run with $MESH_MODELS/trellis2/env/bin/python test/mesh_anybody_test.py."""
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mesh/creature'))
from act import Mover
from anatomy import Anatomy
from gape import mouth
from controls import Leg, spin
from skeleton import facing, fit, skeleton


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
    # It falls on the ground, never into it, and lies still.
    P = clips['Death'][1]
    assert P[..., 2].min() > -.01 and abs(P[-1, :, 2].min()) < .005 and P[-1, :, 2].max() < .8 * P[0, :, 2].max(), (places, P[..., 2].min(), P[-1, :, 2].min())
    assert np.sqrt((np.diff(P[-5:], axis=0) ** 2).sum(-1).mean(1)).max() < .003

# A snake that lies in curves looks along its length with its thick end ahead, however it is turned.
curve = [(.18 * np.sin(4 * y), y, .1) for y in np.linspace(-1, 1, 12)]
v, f = creature(*((a, b, .09) for a, b in zip(curve, curve[1:])), ((*curve[0][:2], .12), (curve[0][0] - .02, -1.12, .12), .13))
for angle in (0, 35, 90, 180):
    c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
    there = v @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    back = facing(there, f)
    c, s = np.cos(back), np.sin(back)
    there = there @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    assert np.degrees(np.arccos(np.clip(np.cos(back + np.radians(angle)), -1, 1))) < 10, (angle, np.degrees(back))
    assert there[-160:, 1].mean() < there[:160, 1].mean() < 0 or there[-160:, 1].mean() < -.8

# A leg reaches its goal in the plane of its knee, keeps its lengths and never bends the other way.
random = np.random.default_rng(0)
for line in ([(0, 0, 1), (0, .02, .5), (0, 0, 0)], [(0, 0, 1), (0, -.1, .6), (0, .15, .3), (0, 0, .1)], [(0, 0, .5), (.4, 0, .6), (.8, 0, 0)], [(.1, 0, 1), (.1, 0, .5), (.1, 0, 0)]):
    line = np.array(line, float)
    leg = Leg(line)
    assert np.allclose(leg.solve(line[0], line[-1], np.eye(3))[0], line, atol=1e-6)
    for goal in [line[0], line[0] - [0, 0, 5], *(line[0] + (line[-1] - line[0]) * random.uniform(.2, 1.1) + random.normal(0, .15, 3) for _ in range(100))]:
        held = spin([0, 0, 1.0], random.uniform(-.5, .5))
        x, R = leg.solve(line[0], goal, held)
        assert np.allclose(np.linalg.norm(np.diff(x, axis=0), axis=1), np.linalg.norm(np.diff(line, axis=0), axis=1), atol=1e-9)
        far = np.linalg.norm(goal - x[0])
        if leg.spans[-1] < far < leg.long:
            assert np.linalg.norm(x[-1] - goal) < 1e-5
        # its hinge stays square to its bones, and the knee on its side of it
        hinge = R[0] @ leg.axis
        assert abs(np.diff(x, axis=0) @ hinge).max() < 1e-3
        bends = [np.cross(a, b) @ hinge for a, b in zip(np.diff(x, axis=0), np.diff(x, axis=0)[1:])]
        assert all(b * k > -1e-6 for b, k in zip(bends, leg.fold)), (bends, leg.fold)

# A front leg that stands nearly straight folds back at its elbow and ahead at its wrist, whichever way it happens to lean.
for lean in (-.01, 0, .01):
    x = Leg(np.array([(0, 0, 1), (0, lean, .64), (0, -lean, .32), (0, 0, 0)], float), fore=True).solve(np.zeros(3), np.array([0, 0, -.8]), np.eye(3))[0]
    assert x[1, 1] > .05 and x[2, 1] < -.05, x

# Without legs it crawls or swims, and an arm is not taken for a leg.
snake = rigged(*creature(((0, -.9, .1), (0, .9, .1), .1)))
assert not snake.legs and 'Crawl' in Mover(snake).deliver()
assert 'Swim' in Mover(rigged(*creature(((0, -.5, .5), (0, .5, .5), .2), ((-.7, 0, .5), (.7, 0, .5), .04))), 'swims').deliver()
# A worm that lies in a curve has a tail, though that ends beside it, and strikes with its front raised while its tail stays down.
way = [(x, y, .2) for x, y in ((-.3, -.95), (-.3, -.5), (-.3, -.1), (-.15, .2), (.15, .45), (.5, .65))]
worm = rigged(*creature(*((a, b, r) for a, b, r in zip(way, way[1:], (.12, .2, .17, .13, .09)))))
assert any(part.kind == 'tail' for part in worm.parts), str(worm)
threat = Mover(worm, 'crawls').deliver()['Threat'][1]
first, last = worm.v[:, 1] < -.9, worm.v[:, 0] > .45
rise = np.ptp(threat[:, first, 2].mean(1))
assert rise > .3 and np.ptp(threat[:, last, 2].mean(1)) < .5 * rise
# Water has no floor: it moves the same wherever it is.
fish = lambda high: Mover(rigged(*creature(((0, -.5, .5 + high), (0, .5, .5 + high), .2), ((-.7, 0, .5 + high), (.7, 0, .5 + high), .04), ((0, .5, .5 + high), (0, 1, .6 + high), .05))), 'swims').deliver()
here, up = fish(0), fish(.5)
for name in here:
    assert abs(up[name][1] - [0, 0, .5] - here[name][1]).max() < 1e-5, name
# An eel bends further in its waves than a plump fish.
bends_ = [max(abs(A[:, 1, 0]).max() for A in Mover(rigged(*creature(((0, -.9, .5), (0, .9, .5), r))), 'swims').wave(24, .07)) for r in (.07, .5)]
assert bends_[0] > 1.4 * bends_[1], bends_
person = rigged(*creature(((0, 0, .8), (0, 0, 1.3), .15), ((0, 0, 1.4), (0, 0, 1.65), .1), ((-.6, 0, 1.2), (.6, 0, 1.2), .05), *legs([(-.2, 0), (.2, 0)], .8)))
assert len(person.legs) == 2 and sum(part.kind == 'limb' for part in person.parts) == 2, str(person)


def snout(open_):
    """A round head with two jaws this many degrees apart, or with none."""
    a = np.radians(open_ / 2)
    return creature(((0, 0, .5), (0, .8, .5), .2), *(((0, 0, .5 + s * .1), (0, -.4 * np.cos(a), .5 + s * (.1 + .4 * np.sin(a))), .1) for s in (-1, 1))) if open_ else creature(((0, -.4, .5), (0, .8, .5), .2))


# A mouth is found where one was modelled open, and its lower jaw is what lies below it.
front = np.array([0, -1.0, 0])
v, f = snout(30)
found = mouth(v, f, v[v[:, 1] < 0], front)
assert 20 < found['open'] < 60 and abs(found['yaw']) < 5, found['open']
tips = v[:, 1] < -.4
assert found['jaw'][tips & (v[:, 2] < .4)].min() > .9 and found['jaw'][tips & (v[:, 2] > .6)].max() < .1
closed, wider = snout(0), snout(50)
assert mouth(*closed, closed[0][closed[0][:, 1] < -.2], front) is None
wide = mouth(*wider, wider[0][wider[0][:, 1] < 0], front)
assert wide is not None and 40 < wide['open'] <= 54, wide
# A gap like a mouth anywhere but in its head is none.
assert mouth(v, f, v[v[:, 1] > .4], front) is None

# Wings of any bones beat, and the body between them hardly moves. A flyer with legs can also walk, take off and land.
flyer = rigged(*creature(((0, -.4, .55), (0, .4, .55), .12), ((0, -.4, .6), (0, -.7, .7), .09), *(((s * .1, 0, .6), (s * .9, .1 * k, .75), .03) for s in (-1, 1) for k in (-1, 1)), *legs([(-.12, 0), (.12, 0)])))
flight = Mover(flyer, 'flies')
fclips = flight.deliver()
assert {'Idle', 'Walk', 'Run', 'Hover', 'Fly', 'Dash', 'TakeOff', 'Land', 'Attack', 'Threat', 'Hit', 'Death'} == set(fclips)
A, P, speed, _, loops = fclips['Fly']
tips, middle = abs(flyer.v[:, 0]) > .8, abs(flyer.v[:, 0]) < .08
assert loops and speed > 0 and np.allclose(P[0], P[-1])
assert np.ptp(P[:, tips, 2], axis=0).min() > .5 and np.ptp(P[:, middle, 2], axis=0).max() < .35
assert fclips['Walk'][3] < .01 and fclips['Walk'][1][..., 2].min() > -.02

# It goes from clip to clip in the air without a jump, far above the ground.
hover, up, down = (fclips[name][1] for name in ('Hover', 'TakeOff', 'Land'))
assert abs(up[-1] - hover[0]).max() < .005 and abs(down[0] - hover[0]).max() < .005 and abs(down[-1] - fclips['Idle'][1][0]).max() < .005
assert min(fclips[name][1][..., 2].min() for name in ('Fly', 'Dash', 'Hover')) > .2 and up[..., 2].min() > -.01 and down[..., 2].min() > -.01
# One wing on each side folds back along the body on the ground, and opens in the air.
drake = Mover(rigged(*creature(((0, -.4, .55), (0, .4, .55), .12), ((0, -.4, .6), (0, -.7, .7), .09), *(((s * .1, -.1, .6), (s * .9, -.1, .75), .05) for s in (-1, 1)), *legs([(x, y) for x in (-.15, .15) for y in (-.3, .35)]))), 'flies', weight='heavy')
wide = lambda P: np.ptp(P[..., 0], axis=1).max()
dclips = drake.deliver()
assert drake.folds and wide(dclips['Walk'][1]) < .75 * wide(dclips['Fly'][1]) and dclips['Death'][1][..., 2].min() > -.01

# It climbs without a stop, however heavy it is, and a heavy one on four legs lifts its front feet first.
for mover, made in ((drake, dclips), (flight, fclips)):
    P = made['TakeOff'][1]
    z = P[:, mover.body, 2].mean(1)
    z = z[z[:len(z) // 2].argmin():]
    z = z[:np.flatnonzero(z >= z[0] + .95 * (z[-1] - z[0]))[0] + 1]
    assert (z[5:-4] - z[1:-8]).min() > .2 * 4 / len(z) * (z[-1] - z[0]), z.round(3)
P = dclips['TakeOff'][1]
leaves = lambda front: min(np.flatnonzero(P[:, leg['foot'], 2].min(1) > .02)[0] for leg in drake.legs if (leg['goal'][1] < 0) == front)
assert leaves(True) < leaves(False), (leaves(True), leaves(False))

# On two legs the weight goes over the foot that stands, and with a long neck it cocks its head and holds it.
bird = rigged(*creature(((0, -.3, .7), (0, .3, .7), .14), ((0, -.35, .75), (0, -.65, 1.25), .07), ((0, -.65, 1.25), (0, -.9, 1.25), .08), ((0, .3, .7), (0, .9, .75), .05), *legs([(-.15, 0), (.15, 0)], .65)))
bmover = Mover(bird, 'walks')
bclips = bmover.deliver()
# what is heavy takes longer over a step, and what is light less
steps = [len(Mover(bird, 'walks', weight=weight).clips()['Walk'][0]) for weight in ('light', 'normal', 'heavy')]
assert steps[0] < steps[1] < steps[2], steps
P = bclips['Walk'][1][:-1]
x = P[:, bmover.body, 0].mean(1) - P[:, bmover.body, 0].mean()
right, left = (P[:, leg['foot'], 2].min(1) > .01 for leg in sorted(bmover.legs, key=lambda leg: leg['side']))
assert x[right & ~left].mean() > .01 and x[left & ~right].mean() < -.01
assert bmover.alert
R = bclips['Idle'][0][:, bmover.neck[-1], :3, :3]
roll = np.degrees(np.arcsin(np.clip(R[:, 2, 0], -1, 1)))
assert any(np.ptp(roll[t:t + 6]) > 6 and np.ptp(roll[t + 6:t + 12]) < 1.5 for t in range(80)), roll.round()

# One without legs never lands.
kite = rigged(*creature(((0, -.4, .55), (0, .4, .55), .12), ((0, -.4, .6), (0, -.7, .7), .09), *(((s * .1, 0, .6), (s * .9, .1 * k, .75), .03) for s in (-1, 1) for k in (-1, 1))))
kclips = Mover(kite, 'flies').deliver()
assert not kite.legs and set(kclips) == {'Idle', 'Fly', 'Dash', 'Attack', 'Threat', 'Hit', 'Death'}
assert all(P[..., 2].min() > .1 for name, (_, P, *_) in kclips.items() if name != 'Death') and abs(kclips['Death'][1][-1, :, 2].min()) < .005

# The report on the kept creatures sees a loop that doesn't close, a pose in the ground and a stretched edge.
from mesh_creature_corpus import boneless, check, measure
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

# Legs that bend as a dog's do have a thigh, a shin and a hock, alike on both sides though one stands a step ahead, and no bone between
# knee and ankle bends in its middle. One whose skin is smeared over its joints is told apart.
hock = lambda x, y: [((x * .6, y, .62), (x, y - .1, .42), .06), ((x, y - .1, .42), (x, y + .1, .2), .045), ((x, y + .1, .2), (x, y, .05), .04), ((x, y, .04), (x, y - .1, .04), .04)]
hound = rigged(*creature(((0, -.45, .66), (0, .4, .66), .13), ((0, -.4, .7), (0, -.75, .9), .09), *hock(-.2, .32), *hock(.2, .4), *legs([(-.2, -.35), (.2, -.35)], .6)))
hmover = Mover(hound, 'walks')
assert sorted(leg['k'] for leg in hmover.legs) == [2, 2, 3, 3], [leg['k'] for leg in hmover.legs]
found = boneless(hmover)
assert found['stiff'] > 60 and found['uneven'] < 5, found
for leg in hmover.legs:
    ids = leg['joints'][:leg['k'] + 1]
    hound.w[:, ids] = .6 * hound.w[:, ids] + .4 * hound.w[:, ids].mean(1, keepdims=True)
assert boneless(hmover)['stiff'] < 15

# Many legs in a row are all found, also when the body lies in a curve or a foot is lost, and feelers and spikes are none of them. A
# wave of steps runs from the head on: each leg steps a little after the one ahead of it and half a step after the one across.
for bow, lost in ((0, ()), (.12, ()), (0, (7,))):
    x = lambda y: bow * np.sin(2.5 * y)
    back = [(x(y), y, .17) for y in np.linspace(-1, 1, 9)]
    feet = [(s, y) for y in np.linspace(-.85, .85, 10) for s in (-1, 1)]
    many = rigged(*creature(*((a, b, .06) for a, b in zip(back, back[1:])), ((x(-1), -1, .18), (x(-1), -1.12, .18), .09),
        *(((x(-1) + s * .05, -1.15, .2), (x(-1) + s * .15, -1.4, .3), .02) for s in (-1, 1)), ((x(1), 1, .17), (x(1), 1.3, .22), .03),
        *(((x(y), y, .2), (x(y), y, .3), .02) for y in (-.3, .3)),
        *(tube_ for i, (s, y) in enumerate(feet) if i not in lost for tube_ in (((x(y), y, .17), (x(y) + s * .2, y, .2), .025), ((x(y) + s * .2, y, .2), (x(y) + s * .3, y, .03), .025)))))
    assert len(many.legs) == 20 - len(lost) and many.many_legs(), (bow, lost, str(many))
    crawler = Mover(many, 'crawls')
    mclips = crawler.deliver()
    assert set(mclips) == {'Idle', 'Crawl', 'Dash', 'Attack', 'Threat', 'Hit', 'Death'}
    for name, least in (('Crawl', .5), ('Dash', .4)):
        _, P, speed, miss, loops = mclips[name]
        n = len(P) - 1
        high = np.array([P[:-1][:, leg['foot'], 2].min(1) for leg in crawler.legs])
        assert loops and speed > 0 and miss < .01 and (high < .005).mean(0).min() >= least, (name, miss, (high < .005).mean(0).min())
        assert high.max(1).min() > .05 * min(leg['long'] for leg in crawler.legs), high.max(1)
        # when in the cycle each foot is up
        when = np.angle(high @ np.exp(2j * np.pi * np.arange(n) / n)) / 2 / np.pi
        for side in (-1, 1):
            row = [t for _, t in sorted((leg['goal'][1], t) for leg, t in zip(crawler.legs, when) if leg['side'] == side)]
            if len(row) == 10:
                lag = (np.diff(row) + .5) % 1 - .5
                assert abs(lag - .12).max() < 1 / n + .01, lag.round(2)
        for i, j in enumerate(crawler.across):
            if j is not None:
                assert abs((when[i] - when[j]) % 1 - .5) < 1 / n + .01, (i, j, when[i], when[j])
    # it rears with its front half and stands on the rest
    P = mclips['Threat'][1]
    front, rear = many.v[:, 1] < -.9, many.v[:, 1] > .3
    assert P[36][front, 2].mean() > many.v[front, 2].mean() + .15 and abs(P[36][rear, 2].mean() - many.v[rear, 2].mean()) < .05
    P = mclips['Death'][1]
    assert P[..., 2].min() > -.01 and abs(P[-1, :, 2].min()) < .005

# Feelers that rest on the ground ahead of it are found as legs, but it doesn't walk on them.
back = [(0, y, .17) for y in np.linspace(-1, 1, 9)]
feet = [(s, y) for y in np.linspace(-.85, .85, 10) for s in (-1, 1)]
probing = rigged(*creature(*((a, b, .06) for a, b in zip(back, back[1:])), ((0, -1, .18), (0, -1.12, .18), .09), ((0, 1, .17), (0, 1.3, .22), .03),
    *(tube_ for s in (-1, 1) for tube_ in (((s * .05, -1.1, .18), (s * .17, -1.3, .2), .025), ((s * .17, -1.3, .2), (s * .25, -1.5, .03), .025))),
    *(tube_ for s, y in feet for tube_ in (((0, y, .17), (s * .2, y, .2), .025), ((s * .2, y, .2), (s * .3, y, .03), .025)))))
assert len(probing.legs) == 22 and probing.many_legs(), str(probing)
prober = Mover(probing, 'crawls')
assert len(prober.legs) == 20 and len(prober.limbs) == 2
P = prober.deliver()['Crawl'][1]
assert P[:, probing.v[:, 1] < -1.4, 2].min() > .015, P[:, probing.v[:, 1] < -1.4, 2].min()


# The thick front pair of a crab are claws that it carries and strikes with. As thin as the others, they are legs.
def crab(thick):
    legs = [(s, y, s * .55, y * 1.6) for y in (-.05, .15, .35) for s in (-1, 1)]
    return rigged(*creature(((0, -.25, .35), (0, .45, .35), .2), *(tube_ for s in (-1, 1) for tube_ in (((s * .12, -.3, .35), (s * .25, -.6, .35), thick), ((s * .25, -.6, .35), (s * .22, -.95, .06), thick))),
        *(tube_ for s, y, x, far in legs for tube_ in (((s * .15, y, .35), (x, far, .4), .035), ((x, far, .4), (x * 1.25, far * 1.1, .04), .035)))))
for thick, claws in ((.075, 2), (.035, 0)):
    walker = Mover(crab(thick), 'walks')
    assert (len(walker.legs), len(walker.limbs)) == (8 - claws, claws), (thick, len(walker.legs), len(walker.limbs))
    if claws:
        clips_, pinch = walker.deliver(), walker.a.v[:, 1] < -.85
        assert clips_['Walk'][1][:, pinch, 2].min() > .05
        assert np.ptp(clips_['Attack'][1][:, pinch, 2].mean(1)) > .1


def patched(v, f, owner, parts, crawls=False):
    """Its rig, with these parts of it hard. owner: which tube each point is of."""
    from hard import on_skin
    part = on_skin(v, dict(v=v, f=f, patch=owner + 1), parts)
    return fit(v, f, (part, parts), crawls), part


def solid(at, size, n=14):
    """A closed block with enough points to bend."""
    g = np.linspace(-1, 1, n)
    v, f = [], []
    for axis in range(3):
        for way in (-1, 1):
            i = len(v)
            for a in g:
                for b in g:
                    p = np.zeros(3)
                    p[axis], p[(axis + 1) % 3], p[(axis + 2) % 3] = way, a, b
                    v.append(np.array(at) + p * size)
            for a in range(n - 1):
                for b in range(n - 1):
                    q = [i + a * n + b, i + (a + 1) * n + b, i + (a + 1) * n + b + 1, i + a * n + b + 1]
                    q = q if way > 0 else q[::-1]
                    f += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    return np.array(v), np.array(f)


# A chest on four stubs whose lid stands open: neither bends in any clip, the lid turns and the chest stays upright under it.
pieces = [solid((0, 0, .4), (.4, .4, .25)), *(tube((x, y, .2), (x, y, .04), .04) for x in (-.3, .3) for y in (-.3, .3))]
top, faces = solid((0, 0, .8), (.4, .4, .1))
opened = spin(np.array([1.0, 0, 0]), np.radians(-25))
top = (top - [0, .4, .68]) @ opened.T + [0, .4, .68]
pieces.append((top, faces))
v = np.concatenate([p[0] for p in pieces])
f = np.concatenate([p[1] + sum(len(q[0]) for q in pieces[:i]) for i, p in enumerate(pieces)])
owner = np.repeat(range(len(pieces)), [len(p[0]) for p in pieces])
parts = [dict(name='chest', patches=[1]), dict(name='lid', patches=[6], hingedOn='chest')]
d, part = patched(v, f, owner, parts)
assert 15 < d['open'] < 35, d['open']
assert d['axis'][0] < -.99 or d['axis'][0] > .99, d['axis']
assert d['hinge'][1] > .3, d['hinge']

from unittest.mock import MagicMock
for blender in ('bpy', 'bmesh', 'mathutils', 'mathutils.kdtree', 'mathutils.bvhtree'):
    sys.modules.setdefault(blender, MagicMock())
from anybody import bent, build
rig, clips, _ = build(d, f, 'walks')
assert 'Jaw' in rig.names
chest, lid_ = part == 0, part == 1
# shut, it lies on the chest and not in it
assert rig.v[lid_, 2].min() > rig.v[chest, 2].max() - 0.03 * np.ptp(rig.v, 0).max(), (rig.v[lid_, 2].min(), rig.v[chest, 2].max())
for name, clip in clips.items():
    P = np.array(clip[1])
    assert max(bent(rig.v[on], P[:, on]) for on in (chest, lid_)) < 0.001, name
    assert P[..., 2].min() > -0.01, (name, P[..., 2].min())
P = np.array(clips['Attack'][1])
gap = np.linalg.norm(P[:, lid_].mean(1) - P[:, chest].mean(1), axis=1)
assert gap.max() > gap[0] + .05, (gap[0], gap.max())
# what would bend all the same is refused, as if the lid had been taken for a piece of the chest
try:
    build(d | dict(part=np.where(lid_, 0, part)), f, 'walks')
    raise AssertionError('it bends')
except Exception as reason:
    assert 'hard part' in str(reason), reason

# Handles on the sides of a chest don't hide where its walls end, and a long fang stays with the lid from which it hangs.
from hard import lid
handles = [solid((x, 0, .25), (.1, .2, .05)) for x in (-.45, .45)]
fang = tube((-.2, -.5, .95), (-.2, -.5, .5), .02)
for extra, of in ((handles, [0, 0]), ([fang], [1])):
    more = pieces + extra
    whose = np.repeat([0, -1, -1, -1, -1, 1, *of], [len(p[0]) for p in more])
    v_ = np.concatenate([p[0] for p in more])
    found = lid(v_, np.concatenate([p[1] + sum(len(q[0]) for q in more[:i]) for i, p in enumerate(more)]), whose, parts)
    ahead = v_[:, 1] < found['hinge'][1] - .1
    assert (found['part'] == whose)[ahead].all(), (of, v_[ahead & (found['part'] != whose)])

# Half the back wall of the lid was taken for a piece of the chest: the lid still turns at its back edge and gets its wall back.
torn = part.copy()
torn[lid_ & (d['v'][:, 1] > .33) & (d['v'][:, 0] > 0)] = 0
found = lid(d['v'], f, torn, parts)
assert abs(found['hinge'] - d['hinge'])[1:].max() < .03, (found['hinge'], d['hinge'])
assert (found['part'] == part)[lid_].mean() > .95, (found['part'] == part)[lid_].mean()
# So does its lining, which nothing but the wall between them ties to it.
inner, in_faces = solid((0, 0, .8), (.36, .36, .06))
inner = (inner - [0, .4, .68]) @ opened.T + [0, .4, .68]
found = lid(np.concatenate([v, inner]), np.concatenate([f, in_faces[:, ::-1] + len(v)]), np.r_[part, np.full(len(inner), -1)], parts)
assert (found['part'][len(v):] == 1).mean() > .95, (found['part'][len(v):] == 1).mean()
# A tooth that would stand out of the roof of the lid keeps it from shutting all the way.
tooth = tube((.2, -.3, .6), (.2, -.3, .93), .02)
found = lid(np.concatenate([v, tooth[0]]), np.concatenate([f, tooth[1] + len(v)]), np.r_[part, np.zeros(len(tooth[0]), int)], parts)
assert 5 < found['open'] < d['open'] - 5, (found['open'], d['open'])

# A mouth that cuts through a hard part takes all of it along or nothing, and the flesh beside it follows.
from hard import on_one_side
block, sides_ = solid((0, 0, 0), (.5, .1, .1), 24)
plate = np.where(block[:, 0] > 0, 0, -1)
for cut, goes in ((.45, 0), (.1, 1)):
    jaw = on_one_side(block, sides_, plate, (block[:, 0] > cut).astype(float))
    assert (jaw[plate == 0] == goes).all(), (cut, goes)
    assert abs(jaw[(plate < 0) & (block[:, 0] < -.2)]).max() == 0

# A patch of a body that runs on down a leg doesn't glue that leg to it. What the leg moves of the body itself stays hard, and so does an all hard leg.
from hard import off_legs
body_, leg_ = solid((0, 0, 1), (.5, .5, .2))[0], solid((.8, 0, .5), (.05, .05, .5), 24)[0]
both, out_ = np.r_[body_, leg_], np.r_[(body_[:, 0] > .4) & (abs(body_[:, 1]) < .2), np.full(len(leg_), True)]
skin = np.c_[~out_, np.zeros(len(both)), out_, np.zeros(len(both))].astype(float)
on_leg = np.arange(len(both)) >= len(body_)
for down, left in ((.7, 0), (-1, 1)):
    kept = off_legs(both, np.where(~on_leg | (both[:, 2] > down), 0, -1), np.array([-1, 0, 1, 2]), skin, np.array([3]))
    assert (kept[~on_leg] == 0).all() and (kept[on_leg] == 0).mean() == left, (down, (kept[on_leg] == 0).mean())

# The skin of a head moves with one bone that turns where it meets the neck, also where the bone that led there moves the shoulders too and another one led to its forehead.
from hard import skull
trunk_, sides_ = solid((0, 0, .7), (.1, .8, .1), 41)
y_, top_ = trunk_[:, 1], trunk_[:, 2] > .75
on_ = y_ < -.5
for begins in (-.1, -.5):
    rows = np.array([(0, .6, .7), (0, .2, .7), (0, begins, .7), (0, .1, .8), (0, -.55, .8)])
    up = np.array([-1, 0, 1, 0, 3])
    main_ = np.where(y_ > .3, 0, np.where(y_ > begins, 1, 2))
    main_[top_ & (y_ < .1)] = 3
    main_[top_ & on_] = 4
    joints_, parents_, skin_, _, _, turns_ = skull(trunk_, sides_, rows, up, np.eye(5)[main_], [], [], on_, np.full(len(trunk_), -1))
    assert abs(joints_[turns_, 1] + .5) < .05 and len(joints_) == (4 if begins > -.5 else 3), (begins, joints_)
    assert skin_[y_ < -.6, turns_].min() > .99 and skin_[y_ > -.4, turns_].max() < .01 and abs(skin_.sum(1) - 1).max() < 1e-9
    assert Anatomy(trunk_, joints_, parents_.tolist(), skin_, [], [], turns_).skull == turns_
assert skull(trunk_, sides_, rows, up, np.eye(5)[main_], [], [], np.zeros(len(trunk_), bool), None)[-1] is None
# The end of an ear that was overlooked belongs to the head, the body behind it doesn't.
from hard import whole_head
whole_ = whole_head(trunk_, sides_, on_ & (y_ > -.75))
assert (whole_ == on_).all()

# A pincer at the end of a limb is one stiff piece, and the limb still reaches to its tip.
from hard import off_legs, stiffen
rows, up = np.array([(0, .2, .7), (0, 0, .7), (0, -.3, .7), (0, -.55, .7), (0, -.8, .7), (0, .8, .7)]), np.array([-1, 0, 1, 2, 3, 0])
own_ = np.eye(6)[np.where(y_ > .1, 0, np.where(y_ > -.3, 1, np.where(y_ > -.55, 2, 3)))]
pincer = off_legs(trunk_, np.where(y_ < -.3, 0, -1), up, own_, [4, 5])
assert (pincer[y_ < -.3] == 0).all(), 'what is all on a limb is no patch that came along with it'
joints_, parents_, skin_, feet_, _ = stiffen(trunk_, sides_, rows, up, own_, [4, 5], [], pincer, [dict(name='pincer')])
assert len(feet_) == 2 and joints_[feet_[0], 1] == -.8 and np.allclose(skin_[pincer == 0, parents_[feet_[0]]], 1)

# Claws that are named as hard are claws, however thin.
armed = crab(.035)
armed.hard = {leg.joints[1] for leg in sorted(armed.legs, key=lambda leg: armed.at[leg.joints[-1], 1])[:2]}
assert armed.find_arms() and len(armed.legs) == 6

# The arms of a mantis are folded: their bones end near its chest, their skin reaches far from it.
bones = np.array([(0, .3, .5), (0, 0, .5), (0, -.1, .8), (0, -.2, 1.1), *((s_ * .15, -.25, .78) for s_ in (-1, 1)), *((s_ * .4, y, 0) for s_ in (-1, 1) for y in (-.3, .4))])
line_ = lambda a, b: np.linspace(a, b, 40)
skin_of = [line_(bones[0], bones[1]), line_(bones[1], bones[2]), line_(bones[2], bones[3]), line_(bones[3], (0, -.5, 1.1)),
           *(line_(bones[k], (bones[k][0], -.55, 1.)) for k in (4, 5)), *(line_(bones[k], bones[1]) for k in range(6, 10))]
mantis = Anatomy(np.concatenate(skin_of), bones, [-1, 0, 1, 2, 2, 2, 1, 0, 1, 0], np.eye(10)[np.repeat(np.arange(10), 40)], [6, 7, 8, 9], [], 3)
assert sorted(part.joints for part in mantis.parts if part.kind == 'limb') == [[4], [5]], mantis.parts

# Told where its face is, it ends up looking ahead however it stood, also where nothing in its shape says which end that is.
from skeleton import turned
chest_, faces_ = v, f
ahead_ = fit(chest_, faces_, (part, parts))
assert ahead_['hinge'][1] > .3
for side, degrees in (('back', 180), ('left', 80), ('right', -100)):
    stood = fit(turned(chest_, np.radians(degrees)), faces_, (part, parts), faces=side)
    assert abs(stood['v'] - ahead_['v']).max() < .05 and stood['hinge'][1] > .3, (side, abs(stood['v'] - ahead_['v']).max(), stood['hinge'])

# A hand that hangs beside a thigh without touching it gets nothing from the leg, which still moves its own skin.
from skeleton import let_go
from weights import step
bar, sides_ = solid((0, 0, 0), (.5, .03, .03), 40)
turned = bar[:, 0] * np.pi
# one bar bent round until its ends nearly meet: an arm on one side, the body in the middle, a leg on the other
ring = np.c_[(.3 + bar[:, 1]) * np.sin(turned * .9), -(.3 + bar[:, 1]) * np.cos(turned * .9), bar[:, 2]]
arm, leg = 1 - step((bar[:, 0] + .25) / .1), step((bar[:, 0] - .15) / .1)
skin = np.c_[1 - arm - leg, arm, leg]
close = bar[:, 0] < -.42
skin[close] = 0, .55, .45
own = let_go(ring, sides_, np.array([-1, 0, 0]), skin)
assert own[close, 2].max() < 1e-6 and abs(own.sum(1) - 1).max() < 1e-9
assert abs(own[~close] - skin[~close]).max() < 1e-6

# A snail: its shell rides on a sole that lies on the ground, and its neck strikes ahead of it.
pieces = [solid((0, .1, .1), (.22, .75, .1), 24), solid((0, .2, .6), (.4, .5, .45), 20), tube((0, -.5, .15), (0, -.95, .75), .11), tube((0, -.95, .75), (0, -1.15, .78), .12)]
v = np.concatenate([p[0] for p in pieces])
f = np.concatenate([p[1] + sum(len(q[0]) for q in pieces[:i]) for i, p in enumerate(pieces)])
owner = np.repeat(range(len(pieces)), [len(p[0]) for p in pieces])
d, part = patched(v, f, owner, [dict(name='shell', patches=[2])], True)
assert 'carried' in d
rig, clips, _ = build(d, f, 'crawls')
assert 'Shell' in rig.names and 'Sole_1' in rig.names
for name, clip in clips.items():
    assert bent(rig.v[part == 0], np.array(clip[1])[:, part == 0]) < 0.001, name
P = np.array(clips['Attack'][1])
assert rig.v[:, 1].min() - P[..., 1].min() > .1, 'its strike reaches ahead of where it stood'
