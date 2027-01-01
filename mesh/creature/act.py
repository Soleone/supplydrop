"""Moves for a creature of any shape. They are written for what its parts do, as anatomy.py found them (feet, head, tail, arms), in lengths
of its own legs, so no clip knows which animal it is on. What hangs loose swings by its own weight.
Units: degrees, and leg lengths for distances. The creature faces -Y, so its left is +X."""
import numpy as np
from controls import Leg, between, spin, to_ground, turn, unit
from knees import give_knees
from weights import step
FPS = 24
# frames of Hover before Land begins, so that what hangs loose already swings
RUN_UP = {'Land': 48}
# The clip that comes after one that ends in another pose than it began.
LEADS = {'TakeOff': 'Hover', 'Land': 'Idle'}
# How long a step takes, by how heavy it looks.
PACE = {'light': 0.82, 'normal': 1, 'heavy': 1.22}
# how far thighs turn in the air from where they stand, in degrees: the front ones of one on four legs, and those that stand out beside a body on six or more
HIP, SPLAYED = 50, 25
# how much later each pair of many legs steps than the one ahead of it, in steps
LAG = 0.12
# how fast a joint of a tail may turn against the one it hangs on, in degrees per frame
FLICK = 14

def mix_pose(a, b, s):
    return {k: a[k] if a[k] is None else mix(a[k], b[k], s) for k in a}

def mix(a, b, s):
    """Between two values, or two of the same nested lists of values."""
    return [mix(x, y, s) for x, y in zip(a, b)] if isinstance(a, (list, tuple, np.ndarray)) else (1 - s) * a + s * b

class Mover:

    def __init__(self, a, way=None, jaw=None, yaw=0, weight='normal', top=None, sole=(), boxy=False):
        """way: walks, crawls, swims or flies. What stands on legs walks unless told otherwise. jaw: the joint that opens its mouth, if it has one. yaw: how far its head is turned.
        weight: light, normal or heavy, how it carries itself. top: the joint of what it carries on its back, such as a shell. sole: the joints
        along its belly, from front to back. boxy: its body is a stiff box with a lid, so it can't bend to move."""
        self.weight, self.light, self.heavy = weight, weight == 'light', weight == 'heavy'
        self.jaw, self.side, self.top, self.sole = jaw, turn(0, yaw), top, list(sole)
        self.way = way or ('walks' if a.legs else 'crawls')
        claws = self.way in ('walks', 'crawls') and a.find_arms()
        # one on many legs walks on them, also when it is said to crawl
        self.many, self.creeps = self.way in ('walks', 'crawls') and a.many_legs(), self.way == 'crawls'
        # those of a few legs are claws, which it carries instead of swinging them like arms
        self.claws = claws and not self.many
        # a long one without legs or a sole has a back that can rise too, whichever way it lies
        _, (long, wide), lies = np.linalg.svd(a.v[:, :2] - a.v[:, :2].mean(0), full_matrices=False)
        self.lies = lies[0] * (np.sign(lies[0, 1]) or 1)
        self.worm = self.way == 'crawls' and not a.legs and not self.many and not self.sole and long > 1.8 * wide
        if self.many:
            self.way = 'walks'
        if self.way != 'walks' and (self.way != 'flies' or len(a.legs) < 2):
            a.release_legs()
        if self.way == 'crawls':
            # its sole lies on the ground and is part of the body
            a.parts = [p for p in a.parts if p.kind not in ('limb', 'bit') or a.at[p.joints[-1], 2] > 0.2 * a.tall]
        knees = give_knees(a)
        self.a, self.J, self.n = a, a.at, len(a.at)
        self.order = [i for i in a.below(a.root)]
        kinds = {kind: [p for p in a.parts if p.kind == kind] for kind in ('head', 'tail', 'limb', 'bit')}
        self.neck = kinds['head'][0].joints if kinds['head'] else []
        self.tail = kinds['tail'][0].joints if kinds['tail'] else []
        self.limbs, self.bits = kinds['limb'], kinds['bit']
        path = a.path(self.neck[0]) if self.neck else []
        # how far a swimmer bends: a slim one all the way, a plump one less, or its flanks would fold. Fins count little in the middle of the widths
        front = a.v[a.v[:, 1] < a.v[:, 1].min() + a.size[1] / 2]
        slim = 0.06 * a.size[1] / np.median(abs(front[:, 0])) if self.way == 'swims' else 1
        self.supple = min(1, slim ** 0.5)
        # one as slender as an eel snakes: its waves are higher and shorter
        self.snakes = np.clip(slim, 1, 1.7)
        # the part of the trunk between the hips and the neck
        self.spine = [k for k in path[1:] if k not in self.neck]
        self.along_back()
        self.wings, self.raised = self.spread() if self.way == 'flies' else ({}, 0)
        self.limbs, self.bits = ([p for p in parts if not self.wings.keys() & p.joints] for parts in (self.limbs, self.bits))
        self.legs, self.cruise, self.across = [], 0, [j for _, j, _ in knees]
        for leg, (k, _, fore) in zip(a.legs, knees):
            line = self.J[leg.joints]
            # skin at the height of the foot doesn't bend with the shin, or it would sink into the ground
            shin = [j for j in a.below(leg.joints[0]) if j not in a.below(leg.joints[k])]
            sole = step(1.5 - a.v[:, 2] / max(line[k, 2], 0.02 * a.size.max()))
            a.w[:, leg.joints[k]] += sole * a.w[:, shin].sum(1)
            a.w[:, shin] *= 1 - sole[:, None]
            foot = np.flatnonzero(a.w[:, a.below(leg.joints[k])].sum(1) > 0.5)
            if not len(foot):
                foot = np.argsort(np.linalg.norm(a.v - line[k], axis=1))[:20]
            bend = Leg(line[:k + 1], fore=fore)
            self.legs.append(dict(joints=leg.joints, k=k, foot=foot, bend=bend, side=leg.side, goal=line[k], long=bend.long))
        # the one of a pair that is bent more shows how both bend, or the first one if neither is
        for i, (l, (_, j, _)) in enumerate(zip(self.legs, knees)):
            if j is not None and (self.legs[j]['bend'].bow, i) > (l['bend'].bow, j):
                l['bend'] = Leg(l['bend'].line, self.legs[j]['bend'])
                l['long'] = l['bend'].long
        # legs in front fold tighter in the air than those that trail behind, and one with a hock would curl up if it weren't stretched
        middle = np.mean([l['goal'][1] for l in self.legs]) if self.legs else 0
        for l in self.legs:
            l['tuck'] = 0.7 if len(self.legs) > 2 and l['goal'][1] < middle else 1.15 if l['k'] > 2 else 1
            # six legs or more keep about the shape in which they stand, a little closer to the body, the hind ones trailing
            chord = l['bend'].line[-1] - l['bend'].line[0]
            l['splayed'] = 0.96 * np.linalg.norm(chord) * unit(chord * [0.8, 1, 1] + [0, 0.14 * l['long'] * np.sign(l['goal'][1] - middle), 0])
        self.still = self.settle()
        self.hinge_wings()
        self.h = np.median([self.J[l['joints'][0], 2] for l in self.legs]) if self.legs else 0.4 * a.size.max()
        # on stubs of legs a box hops
        self.hops = boxy and bool(self.legs) and self.h < 0.35 * a.tall
        # what it turns about: above its feet, or in water its middle
        feet = np.mean([l['goal'] for l in self.legs], 0) if self.legs else a.v.mean(0)
        self.pivot = np.array([0, feet[1], feet[2] if self.way == 'swims' else self.h])
        # how hard each joint is pulled to its place and how much of its speed it keeps: muscles hold an arm, a tail swings. In water every joint lags behind the one before it, so those of a long row are pulled harder
        ground_bit = lambda p: self.way == 'walks' and a.under[p.joints[0]].any() and a.v[a.under[p.joints[0]], 2].min() < 0.025 * a.size.max()
        self.loose = {k: how for kind, how, parts in (('tail', (1 - 0.5 ** max(len(self.tail) / 3, 1), 0.15) if self.way == 'swims' else (0.4, 0.45), kinds['tail']), ('limb', (0.7, 0.2), self.limbs), ('bit', (0.7, 0.2), self.bits)) for p in parts if kind != 'bit' or (self.long(p) > 0.15 * a.size.max() and not ground_bit(p)) for k in p.joints}
        self.ends = {k: self.J[a.kids[k]].mean(0) if a.kids[k] else self.tip(k) for k in range(self.n)}
        self.thick = {k: self.around(k) for k in range(self.n)}
        fixed = [k for k in range(self.n) if k not in self.wings and not any(k in a.below(j) for j in self.loose) and not any(k in a.below(l['joints'][0]) for l in self.legs)]
        self.core = a.w[:, fixed].sum(1) > 0.6
        trunk = a.w[:, [k for k in fixed if k not in self.neck and k != self.jaw and not any(k in a.below(j) for j in self.neck[:1])]].sum(1) > 0.6
        self.body = trunk if trunk.sum() > 50 else self.core
        body = a.v[self.core]
        self.belly = body[:, 2].min()
        # whether it crouches deep before it jumps, for which its belly has to be well off the ground
        self.deep = self.heavy and self.belly > 0.3 * self.h
        wide, long, tall = np.ptp(body, 0)
        self.alert, self.proud = self.way == 'walks' and len(self.legs) == 2 and len(self.neck) >= 3, self.folds and bool(self.legs) and len(self.neck) >= 2
        self.flat, self.upright = wide > 0.95 * tall, tall > long or (self.way == 'flies' and self.belly < 0.15 * tall)
        # one that flies comes down on its belly, or on its face when it stands taller than it is long
        self.kneels = self.way == 'flies' and tall <= long

    def along_back(self):
        """The joints of a long back, wherever its root is, and how far along each is: 0 at the first pair of legs, 1 at the next one.
        One without legs is measured as if it had five pairs from end to end."""
        self.back, self.rank = [], {}
        if not (self.many or self.worm):
            return
        a = self.a
        # a wide body has more than one line of joints side by side
        self.back = sorted({*a.trunk, *self.neck, *self.tail[:None if self.worm else 1]})
        if self.worm:
            self.rows = 5
            skin = a.v[:, :2] @ self.lies
            self.rank = dict(enumerate((self.J[:, :2] @ self.lies - skin.min()) / np.ptp(skin) * (self.rows - 1)))
            return
        hips = np.sort([self.J[l.joints[0], 1] for l in a.legs])
        # of both legs of each pair together
        rows = max(sum(l.side == s for l in a.legs) for s in (-1, 1))
        mean = [np.mean(x) for x in np.array_split(hips, rows)]
        gap = np.diff(mean).mean()
        place = lambda y: np.interp(y, mean, range(rows)) + min(y - mean[0], 0) / gap + max(y - mean[-1], 0) / gap
        self.rank = {k: place(self.J[k, 1]) for k in range(self.n)}
        self.rows = rows

    def spread(self):
        """The joints of its wings, whatever their bones look like, with how far each is from where they begin (0) to their tips (1),
        and how many degrees they are raised: all that reaches out to the sides further than its body and what hangs below that."""
        a, half = self.a, abs(self.a.v[:, 0]).max()
        hang = {k for p in self.limbs + self.bits if abs(self.J[p.joints[-1], 0]) < 0.6 * half and self.J[p.joints[-1], 2] < self.J[a.root, 2] for k in p.joints}
        middle = {a.root, *self.spine, *self.neck, *self.tail}
        legs = {k for l in a.legs for k in a.below(l.joints[0]) + a.path(l.joints[0])}
        body = np.isin(a.w.argmax(1), list(middle))
        self.begin = np.clip(np.quantile(abs(a.v[body, 0]), 0.8), 0.06 * half, 0.4 * half)
        out = {k: (abs(self.J[k, 0]) - self.begin) / (half - self.begin) for k in range(self.n) if k not in hang | middle | legs and abs(self.J[k, 0]) > self.begin}
        # a horn begins nearer to its head than to its wing
        far = lambda k, others: np.linalg.norm(self.J[others] - self.J[k], axis=1).min()
        for side in (-1, 1):
            tops = [k for k in out if a.par[k] not in out and np.sign(self.J[k, 0]) == side]
            root = max(tops, key=lambda k: a.under[k].sum(), default=None)
            for k in tops:
                if self.neck and k != root and far(k, self.neck) < far(k, [root]):
                    out = {j: u for j, u in out.items() if j not in a.below(k)}
        self.half = half
        near = [self.J[k, 2] for k, u in out.items() if u < 0.3]
        self.shoulder = np.median(near) if near else self.J[a.root, 2]
        # how far they are raised as they were modelled
        far = np.array([self.J[k] for k, u in out.items() if u > 0.5]).reshape(-1, 3)
        return out, np.degrees(np.arctan2(far[:, 2] - self.shoulder, abs(far[:, 0]) - self.begin)).mean() if len(far) else 0

    def hinge_wings(self):
        """How its wings fold and how it holds them in the air. Those of a bat or a dragon sweep back along its flanks; the wings of an
        insect lie there already, and swept they would only stand out more."""
        a, self.roots = self.a, {}
        for side in (-1, 1):
            tops = [k for k in self.wings if a.par[k] not in self.wings and np.sign(self.J[k, 0]) == side]
            if tops:
                # not an ear beside it
                self.roots[side] = max(tops, key=lambda k: a.under[k].sum())
        # how far the front of its trunk points up. A head without a body has none.
        self.slope = 0
        if len(self.roots) == 2 and self.legs and self.neck and self.neck[0] != a.root:
            shoulder = np.mean([self.J[k] for k in self.roots.values()], 0)
            hips = np.array([self.J[l['joints'][0]] for l in self.legs])
            hip = hips[hips[:, 1] > hips[:, 1].max() - 0.15 * a.size.max()].mean(0)
            # shoulders right above the hips say nothing about it
            if np.linalg.norm((shoulder - hip)[1:]) > 0.15 * a.size.max():
                # wings may sit high on a back that lies lower than them
                self.slope = max(min(np.degrees(np.arctan2(p[2] - hip[2], max(hip[1] - p[1], 0))) for p in (shoulder, self.J[self.neck[0]])), 0)
        wide, slopes, shares = [], [], []
        main = a.w.argmax(1)
        for side, k in self.roots.items():
            on = np.isin(main, a.below(k))
            skin = a.v[on]
            wide.append(abs((skin - self.J[k]) @ turn(0, side * 80).T + self.J[k])[:, 0].max() / self.half)
            normal = np.linalg.svd(skin - skin.mean(0), full_matrices=False)[2][2]
            # how far its rear edge hangs down
            slopes.append(np.degrees(np.arctan2(abs(normal[1]), np.hypot(normal[0], normal[2]))))
            shares.append(on.sum() / max(np.isin(main, [j for j in self.wings if np.sign(self.J[j, 0]) == side]).sum(), 1))
        self.folds = len(wide) == 2 and max(wide) < 0.6 and min(shares) > 0.9
        # up from level, curl of the tips, folded, held as in flight
        # a bat wraps itself in them, one that stands on four legs carries them half open over its back
        self.rest = (self.raised, 0, 0, 0) if not (self.folds and self.legs) else (10, 0, 1, 0) if len(a.legs) == 2 else (0, 35, 0.68, 0)
        if self.folds:
            self.chord = np.mean(slopes)
            # they lie along its back, but not in the ground
            high = np.mean([self.J[k, 2] for k in self.roots.values()]) - 0.08 * a.size.max()
            self.droop = np.clip(self.slope - 5, 0, np.degrees(np.arcsin(np.clip(high / (self.half - self.begin), 0, 0.9))))

    def flap(self, A, up, curl, fold, air, pitch):
        """Turns the wings about where they begin, up from level by some degrees, and their tips by curl more. fold: 1 lies along the body.
        air: 1 holds them level however far the body, now at pitch, leans."""
        u = np.linspace(0, 1, 65)
        way = np.radians(up - self.raised + curl * u)
        along = np.r_[0, np.cumsum((np.cos(way[1:]) + np.cos(way[:-1])) / 128)], np.r_[0, np.cumsum((np.sin(way[1:]) + np.sin(way[:-1])) / 128)]
        long = self.half - self.begin
        before, after = {}, {}
        for side, k in self.roots.items() if self.folds else ():
            span = turn(0, 0, -side * self.raised)
            before[side] = self.about(k, span @ turn(air * (self.chord - 6)) @ span.T)
            after[side] = self.about(k, turn(-air * pitch) @ turn(-self.droop * fold) @ turn(0, side * 82 * fold) @ turn((self.chord - 70) * fold))
        for k, at in self.wings.items():
            side, p = np.sign(self.J[k, 0]), self.a.par[k]
            while p in self.wings:
                p = self.a.par[p]
            R = turn(0, 0, -side * (up - self.raised + curl * at))
            base = [side * (self.begin + long * np.interp(at, u, along[0])), 0, self.shoulder + long * np.interp(at, u, along[1])]
            M = np.eye(4)
            M[:3, :3], M[:3, 3] = R, base - R @ [side * (self.begin + long * at), 0, self.shoulder]
            if self.folds:
                M = after[side] @ M @ before[side]
            A[k] = A[max(p, 0)] @ M

    def about(self, k, R):
        """A turn about a joint."""
        M = np.eye(4)
        M[:3, :3], M[:3, 3] = R, self.J[k] - R @ self.J[k]
        return M

    def settle(self):
        """Leaves each point of the skin to the four joints that move it most. Those inside the body that never bend by themselves count as
        the one they follow, or they would take the place of joints that do. Returns them."""
        a = self.a
        bend = {a.root, self.jaw, self.top, *self.sole, *self.back, *self.spine, *self.neck, *self.tail, *self.wings} | {k for part in a.legs + self.limbs + self.bits for k in part.joints}
        # a wave goes through all of them
        still = [k for k in self.order if k not in bend and self.way in ('walks', 'flies')]
        for k in still[::-1]:
            a.w[:, a.par[k]] += a.w[:, k]
            a.w[:, k] = 0
        np.put_along_axis(a.w, np.argsort(a.w, 1)[:, :-4], 0, 1)
        a.w[a.w < 0.02] = 0
        a.w /= a.w.sum(1, keepdims=True)
        return still

    def long(self, part):
        return np.linalg.norm(np.diff(self.J[part.joints], axis=0), axis=1).sum()

    def tip(self, k):
        """The far end of the skin a last joint carries."""
        on = self.a.w[:, k] > 0.5
        from_ = self.J[k] - self.J[self.a.par[k]] if self.a.par[k] >= 0 else np.array([0, -1.0, 0])
        if not on.any():
            return self.J[k] + from_
        q = self.a.v[on]
        return q[((q - self.J[k]) @ unit(from_)).argmax()]

    def around(self, k):
        """How thick the skin is around a joint."""
        on = self.a.w[:, k] > 0.5
        if not on.any():
            return 0.01
        way = unit(self.ends[k] - self.J[k])
        off = self.a.v[on] - self.J[k]
        return np.median(np.linalg.norm(off - np.outer(off @ way, way), axis=1))

    def row(self, leg):
        """Where a leg stands from hind to front, counting those on its side."""
        same = sorted((l['goal'][1] for l in self.legs if l['side'] == leg['side']), reverse=True)
        return same.index(leg['goal'][1])

    def pose(self, c):
        """What every joint does to the skin. c: move, turn: of the body; spine, neck, tail: (pitch, yaw) spread over it; feet: for
        each leg where its foot goes from its place, how far it tips and whether it lets go; limbs: (raise, swing) of each; jaw: how far it opens; high: from the ground, 0, to where it flies, 1."""
        J, A = self.J, np.tile(np.eye(4), (self.n, 1, 1))
        g = {k: np.eye(3) for k in range(self.n)}
        # a heavy one with a long neck carries its head high
        bear = (self.heavy and self.proud) * c['bear']
        for part, (pitch, yaw) in ((self.spine, c['spine']), (self.neck, np.multiply(c['neck'], self.supple) + (-44 * bear, 0))):
            for k in part:
                g[k] = turn(pitch / len(part), yaw / len(part))
        if self.neck:
            g[self.neck[-1]] = turn(24 * bear) @ turn(*np.multiply(c['head'], self.supple)) @ g[self.neck[-1]]
        for i, k in enumerate(self.tail):
            wave = c['wag'] * np.sin(2 * np.pi * (c['time'] - 0.12 * i)) * (i + 1) / len(self.tail)
            g[k] = turn(c['tail'][0] / len(self.tail), c['tail'][1] / len(self.tail) + wave)
        if self.back:
            # each joint of its back turns as the wave of its steps and the height to which it rears want it there
            way = {k: self.winding(c, self.rank[k]) for k in self.back}
            for k in self.back:
                if k != self.a.root:
                    g[k] = way[next(j for j in self.a.path(k)[-2::-1] if j in way)].T @ way[k] @ g[k]
        for limb, (up, swing) in zip(self.limbs, c['limbs']):
            for i, k in enumerate(limb.joints):
                share = 0.75 if i == 0 else 0.45
                g[k] = turn(-swing * share, 0, -limb.side * up * share)
        if self.jaw is not None:
            g[self.jaw] = self.side @ turn(c['jaw']) @ self.side.T
        if self.top is not None:
            g[self.top] = turn(*c['load'])
        if c['reach']:
            self.stretch(g, c['reach'])
        R = turn(*c['turn'])
        for k in self.order:
            if k == self.a.root:
                R = R @ way[k] if self.back else R
                A[k, :3, :3] = R
                A[k, :3, 3] = self.pivot + np.array(c['move']) * self.h + [0, 0, c['high'] * self.cruise] - R @ self.pivot
            else:
                M = np.eye(4)
                M[:3, :3], M[:3, 3] = g[k], J[k] - g[k] @ J[k]
                A[k] = A[self.a.par[k]] @ M
        for i, k in enumerate(self.sole):
            # waves run along it from back to front, and it grips the ground between them
            p = 2 * np.pi * (c['time'] + 2 * i / (len(self.sole) - 1))
            A[k, :3, 3] += c['ripple'] * self.a.size[1] * np.array([0, np.cos(p), 0.5 * (1 + np.sin(p))]) * [0, 0.5, 1]
        if self.wings:
            self.flap(A, *c['wings'], c['turn'][0])
        if self.back:
            # what rears stands on its hind part, which stays where it is
            k = min(self.back, key=lambda k: abs(self.rank[k] - self.rows / 2 - 0.5))
            R = turn(*c['turn'])
            A[:, :3, 3] += R @ (self.J[k] - self.pivot) + self.pivot + np.array(c['move']) * self.h - A[k, :3, :3] @ self.J[k] - A[k, :3, 3]
        self.hips = np.array([(lambda B: B[:3, :3] @ J[leg['joints'][0]] + B[:3, 3])(A[max(self.a.par[leg['joints'][0]], 0)]) for leg in self.legs])
        A[:, :3, 3] += self.pulled(A, c['feet'])
        self.miss = 0
        if c['hop'] is not None:
            # it rocks on its feet or leaves the ground with all of them
            for leg in self.legs:
                self.follow(A, leg['joints'][0])
            A[:, 2, 3] += c['hop'] * self.a.tall - self.skin([A])[0, :, 2].min()
            return A
        for leg, (off, tip, free) in zip(self.legs, c['feet']):
            self.place(A, leg, np.array(off) * self.h, tip, free, c['hang'], c['above'])
        return A

    def stretch(self, g, far):
        """Straightens its neck towards what is ahead: 1 goes all the way, and less than 0 draws it back into a tighter curve. Its head stays level."""
        line = [k for k in self.neck]
        ends = [self.J[b] - self.J[a] for a, b in zip(line, line[1:])]
        held = np.eye(3)
        for i, (k, way) in enumerate(zip(line, ends)):
            x = between(way, [0, -1, 0.9 * (1 - i / len(ends))])
            axis = np.array([x[2, 1] - x[1, 2], x[0, 2] - x[2, 0], x[1, 0] - x[0, 1]])
            R = spin(unit(axis), far * np.arccos(np.clip((np.trace(x) - 1) / 2, -1, 1))) if np.linalg.norm(axis) > 1e-6 else np.eye(3)
            g[k] = held.T @ R @ g[k]
            held = R
        g[line[-1]] = held.T @ g[line[-1]]

    def winding(self, c, rank):
        """How the back is turned at this pair of legs."""
        sway, rear = c['sway'], c['rear']
        return turn(-rear * step((self.rows / 2 - rank) / 2.5), sway * np.sin(2 * np.pi * (c['time'] - LAG * rank)), 178 * step(1.5 * c['over'] - 0.5 * rank / (self.rows - 1)))

    def pulled(self, A, feet):
        """How far the body has to give so that every leg reaches the place of its foot."""
        shift = np.zeros(3)
        pairs = []
        for leg, (off, tip, free) in zip(self.legs, feet):
            B = A[max(self.a.par[leg['joints'][0]], 0)]
            if free < 0.5:
                pairs.append((B[:3, :3] @ self.J[leg['joints'][0]] + B[:3, 3], self.ground(leg, np.array(off) * self.h, tip), 0.995 * leg['long'], 1 - 2 * free))
        for _ in range(20):
            for hip, goal, long, share in pairs:
                way = goal - hip - shift
                far = np.linalg.norm(way)
                if far > long:
                    shift += share * (1 - long / far) * way
        return shift

    def ground(self, leg, off, tip):
        """Where the ankle is when the foot stands, tipped this far, at off from its place."""
        skin = (self.a.v[leg['foot']] - self.J[leg['joints'][leg['k']]]) @ turn(tip).T
        return np.array([*(leg['goal'] + off)[:2], off[2] - skin[:, 2].min()])

    def place(self, A, leg, off, tip, free, hang, over=False):
        """Bends a leg so that its foot stands where it should. free: how far it hangs from the body instead.
        hang: (0 as it stands or 1, back, down, toes) then, as far from its hip in lengths of the leg and with its toes this far down.
        over: whether the ground is below it, so that no foot hangs into it."""
        ids, k, J = leg['joints'], leg['k'], self.J
        stiff = A[self.a.par[ids[0]]].copy() if self.a.par[ids[0]] >= 0 else A[ids[0]].copy()
        at = lambda j: stiff[:3, :3] @ J[j] + stiff[:3, 3]
        line = np.array([at(j) for j in ids[:k + 1]])
        share, back, down, toes = hang
        splayed = len(self.legs) >= 6
        hung = leg['bend'].line[-1] - leg['bend'].line[0]
        aim = leg['splayed'] if splayed else leg['tuck'] * np.array([0.6 * hung[0], back * leg['long'], -down * min(leg['long'], np.linalg.norm(hung[1:]))])
        # the foot keeps its own way up
        loose = stiff[:3, :3] @ turn(share * toes * (0.25 if splayed else 1))
        u, _, w = np.linalg.svd((1 - free) * turn(tip) + free * loose)
        foot = u @ w
        goal = (1 - free) * self.ground(leg, off, tip) + free * (line[0] + stiff[:3, :3] @ ((1 - share) * hung + share * aim))
        if over and free:
            goal[2] = max(goal[2], -((self.a.v[leg['foot']] - J[ids[k]]) @ foot.T)[:, 2].min())
        x, turns = leg['bend'].solve(line[0], goal, stiff[:3, :3])
        # or it would swing right through the belly
        most = SPLAYED if splayed else HIP if len(self.legs) == 4 and leg['tuck'] < 1 else 180
        x, turns = self.within(x, turns, stiff[:3, :3], 180 - free * (180 - most))
        if free < 0.5:
            self.miss = max(self.miss, np.linalg.norm(x[-1] - goal))
        for j, R, at_ in zip(ids, turns, x):
            self.set(A, j, R, at_)
        self.set(A, ids[k], foot, x[-1])
        for j in ids:
            for kid in self.a.kids[j]:
                if kid not in ids[:k + 1]:
                    self.follow(A, kid)

    def within(self, x, turns, held, most):
        """A leg whose thigh turns no further than this many degrees from where it stood."""
        R = held.T @ turns[0]
        axis = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
        angle = np.degrees(np.arccos(np.clip((np.trace(R) - 1) / 2, -1, 1)))
        if angle <= most:
            return x, turns
        back = held @ spin(unit(axis), np.radians(most - angle)) @ held.T
        return x[0] + (x - x[0]) @ back.T, back @ turns

    def set(self, A, j, R, place):
        A[j, :3, :3], A[j, :3, 3] = R, place - R @ self.J[j]

    def follow(self, A, j):
        A[j] = A[self.a.par[j]]
        for kid in self.a.kids[j]:
            self.follow(A, kid)

    def swing(self, frames, loops, limp, rest):
        """Lets loose ends lag behind the body and swing past it, each joint pulled to where the pose wants it, and lie on the ground
        instead of in it. Water has no ground and carries them. limp: for each frame, how far everything that hangs from the body has
        given up and falls. rest: how far it has come to rest."""
        water = self.way == 'swims'
        A = np.array(frames)
        rounds = 3 if loops else 1
        loose = self.loose
        legs = {k for l in self.legs for k in self.a.below(l['joints'][0])}
        bits = {k for p in self.bits for k in p.joints}
        now = {k: A[0, k, :3, :3] @ self.ends[k] + A[0, k, :3, 3] for k in loose}
        speed = {k: np.zeros(3) for k in now}
        out = A.copy()
        n = len(A) - 1 if loops else len(A)
        for t in range(rounds * n):
            f = t % n
            if rest[f] == 1:
                # an arm would creep along the ground forever
                out[f] = out[f - 1]
                continue
            B, moved = out[f], set()
            for k in self.order:
                p = self.a.par[k]
                if k not in now:
                    # what hangs from something loose comes along
                    if p in moved:
                        B[k] = B[p] @ np.linalg.inv(A[f, p]) @ A[f, k]
                        moved.add(k)
                    continue
                pull, drag = loose[k]
                # on its back its legs stay up instead of reaching around it for the ground; stiff bits barely droop
                gone = 0 if water else limp[f] * (0.25 if self.flat and k in legs else 0.4 if k in legs else 0.15 if k in bits else 1)
                M = B[p] @ np.linalg.inv(A[f, p]) @ A[f, k]
                o, want = M[:3, :3] @ self.J[k] + M[:3, 3], M[:3, :3] @ self.ends[k] + M[:3, 3]
                long = np.linalg.norm(want - o)
                speed[k] = drag * speed[k] + pull * (1 - 0.85 * gone) * (want - now[k]) - [0, 0, 0.09 * gone * long]
                speed[k] *= 1 - rest[f]
                now[k] = now[k] + speed[k]
                # its skin stays above the ground
                floor = min(self.thick[k], self.ends[k][2]) if gone < 0.01 else self.thick[k]
                way = unit(now[k] - o) * long
                if o[2] + way[2] < floor and not water:
                    way[2] = np.clip(floor - o[2], -long, long)
                    way[:2] = unit(way[:2]) * np.sqrt(max(long ** 2 - way[2] ** 2, 0))
                    speed[k] *= [0.5, 0.5, 0]
                # a thick joint can only bend so far before its skin folds
                ref, u = unit(want - o), unit(way)
                ang = np.arccos(np.clip(ref @ u, -1, 1))
                lim = min(np.radians(28), 0.3 * long / max(self.thick[k], 1e-4))
                if ang > lim:
                    way = (np.cos(lim) * ref + np.sin(lim) * unit(u - (ref @ u) * ref)) * long
                    speed[k] *= 0.5
                now[k] = o + way
                self.set(B, k, between(want - o, now[k] - o) @ M[:3, :3], o)
                moved.add(k)
        if loops:
            out[-1] = out[0]
        return out

    def skin(self, A, on=slice(None)):
        v, w = np.c_[self.a.v, np.ones(len(self.a.v))][on], self.a.w[on]
        return np.stack([np.einsum('vab,vb->va', (w @ a[:, :3].reshape(len(a), 12)).reshape(-1, 3, 4), v) for a in A])

    # the clips

    def calm(self, **more):
        return dict(move=(0, 0, 0), turn=(0, 0, 0), spine=(0, 0), neck=(0, 0), head=(0, 0, 0), tail=(0, 0), wag=0, time=0, load=(0, 0, 0), ripple=0, reach=0, hop=None, sway=0, rear=0, over=0, jaw=0, wings=self.rest, high=0, above=False, bear=1, limbs=[(0, 0)] * len(self.limbs), hang=(0, 0, 0, 0),
            feet=[((0, 0, 0), 0, 0)] * len(self.legs)) | more

    def slack(self, low):
        """How far each foot can go to the front and back from under its hip, in leg lengths, with the body this much lower."""
        out = []
        for l in self.legs:
            off = l['goal'] - self.J[l['joints'][0]] + [0, 0, low * self.h]
            out.append(np.sqrt(max((0.97 * l['long']) ** 2 - off[2] ** 2 - off[0] ** 2, (0.2 * self.h) ** 2)) / self.h)
        return np.array(out)

    def gait(self, frames, stride, duty, lift, low, bob, lean=0):
        """Steps with any number of legs: those behind each other follow in turn, and those beside each other take turns."""
        rows = max(sum(l['side'] == s for l in self.legs) for s in (-1, 0, 1))
        # a belly that touches the ground is carried a little above it
        low -= max(0.12 - self.belly / self.h, 0)
        slack = self.slack(low)
        half = min(stride * duty / 2, slack.min() * 0.95)
        # legs that stand far out are drawn in, so that they can step both ways
        out = [(l['goal'][1] - self.J[l['joints'][0], 1]) / self.h for l in self.legs]
        drawn = [np.clip(y, -room, room) - y for y, room in zip(out, slack - half)]
        stride = 2 * half / duty
        # no foot goes up further than its leg can fold, which one of many that stands beside its hip hardly has to
        beside = [self.many * np.linalg.norm((l['goal'] - self.J[l['joints'][0]])[:2]) for l in self.legs]
        folded = [np.sqrt(max((1.2 * l['bend'].spans[-1]) ** 2 - x * x, 0)) for l, x in zip(self.legs, beside)]
        lifts = [np.clip((self.J[l['joints'][0], 2] - self.ground(l, np.zeros(3), 35)[2] - z) / self.h - low, 0.04, lift) for l, z in zip(self.legs, folded)]
        start = []
        for l in self.legs:
            row = self.row(l)
            if self.many:
                start.append((0.5 * (l['side'] > 0) - LAG * self.rank[l['joints'][0]]) % 1)
            elif len(self.legs) == 3:
                start.append(sorted(range(3), key=lambda i: self.legs[i]['goal'][0]).index(self.legs.index(l)) / 3)
            else:
                # four legs walk in four beats and trot in two, six and more go in tripods
                start.append((0.5 * (l['side'] > 0) + row * (0.25 if rows == 2 and duty > 0.55 else 0.5 if rows == 2 else 0.5 + 0.06)) % 1)
        poses = []
        apart = np.ptp([self.J[l['joints'][0], 1] for l in self.legs])
        beats = 2 if len(self.legs) != 3 else 3
        two = len(self.legs) == 2
        for t in range(frames + 1):
            p = t / frames
            feet = []
            for l, s, y0, lift in zip(self.legs, start, drawn, lifts):
                q = (p + s) % 1
                if q < duty:
                    y, z, tip = half * (2 * q / duty - 1), 0, 22 * step((q / duty - 0.75) / 0.25)
                else:
                    u = (q - duty) / (1 - duty)
                    # leaves and lands at the speed of the ground
                    back = half * (1 - 2 * (u * u * (3 - 2 * u)))
                    y = back + 2 * half / duty * (1 - duty) * (u * (1 - u) ** 2 - u * u * (1 - u))
                    z, tip = lift * np.sin(np.pi * u), 22 + 28 * np.sin(np.pi * min(u * 1.6, 1)) - 26 * step(u / 0.9)
                feet.append(((0, y0 + y, z), tip, 0))
            wave, up = np.sin(2 * np.pi * p), np.cos(2 * np.pi * beats * p)
            c = dict(move=(-0.02 * wave, 0, -low + bob * up), turn=(lean + 1.2 * up, 1.5 * wave, 2.5 * wave), spine=(0, -4 * wave), neck=(-0.7 * lean, 3 * wave), head=(-2 * up, 0, 0))
            if self.many:
                c = dict(move=(0, 0, -low), sway=6)
            sinks = lambda p, ahead: sum(step(q / 0.1) * step((0.36 - q) / 0.26) for l, s in zip(self.legs, start) if (l['tuck'] < 1) == ahead for q in [(p + s) % 1])
            if self.heavy and len(self.legs) == 4:
                # each end of its body sinks as a foot takes up the weight there, and leans over the feet that stand
                fore, hind = 0.06 * sinks(p, True), 0.06 * sinks(p, False)
                over = np.mean([l['side'] * np.cos(2 * np.pi * (p + s - duty / 2)) for l, s in zip(self.legs, start)])
                c = dict(move=(0.07 * over, 0, -low + bob * up - (fore + hind) / 2), turn=(lean + np.degrees((fore - hind) * self.h / apart), 1.5 * wave, 3 * over), spine=(0, -4 * wave), neck=(8 * sinks(p - 0.07, True), 3 * wave), head=(0, 0, -2 * over))
            swings = [np.sin(2 * np.pi * (p + (0.5 if limb.side > 0 else 0))) for limb in self.limbs]
            if two:
                # its weight goes over the foot that stands, 1 is the left one, and its hips go forward with the other. It is highest over a
                # foot when it walks and in the air when it runs.
                over, ahead = np.cos(2 * np.pi * (p - duty / 2 + 0.5)), np.cos(2 * np.pi * p)
                up = np.cos(4 * np.pi * (p - duty / 2)) * (1 if duty > 0.5 else -1)
                c = dict(move=(0.06 * over, 0, -low + bob * up - 0.05 * self.heavy * sinks(p, False)), turn=(lean + 1.2 * up, 4 * ahead, 3 * over), spine=(0, -4 * ahead), neck=(-0.7 * lean, 0 if self.spine else -4 * ahead), head=(-2 * up, 0, -2 * over), tail=(0, -5 * ahead))
                swings = [limb.side * ahead for limb in self.limbs]
            # small arms of one that carries its body level only bob along
            far = 26 if duty > 0.55 else 40
            far = 8 if two and not self.upright else far
            arms = [self.lifted(limb, 14 + 4 * up) if self.claws else (0, far * x) if self.hangs(limb) else (4 * up, 0) for limb, x in zip(self.limbs, swings)]
            if self.many:
                arms = self.feeling(p)
            poses.append(self.calm(**c, wag=5, time=p, limbs=arms, feet=feet, wings=np.add(self.rest, (2 * up, 0, 0, 0))))
        return poses, stride * self.h * FPS / frames

    def feeling(self, p, up=0):
        """Feelers held up off the ground, wherever they point, that take turns to reach higher."""
        return [self.lifted(limb, 20 + up + 9 * np.sin(2 * np.pi * p + limb.side)) for limb in self.limbs]

    def lifted(self, limb, much):
        """Raises a limb by this many degrees, whichever way it points."""
        way = unit((self.ends[limb.joints[-1]] - self.J[limb.joints[0]])[:2])
        return much * np.array([abs(way[0]), -way[1]])

    def hangs(self, limb):
        way = unit(self.ends[limb.joints[-1]] - self.J[limb.joints[0]])
        return way[2] < -0.45

    def wave(self, frames, reach, beat=1):
        """Moves without legs: waves run through the whole body from its front to its back, whatever its bones are.
        A long one winds from side to side, a flat wide one beats its sides, and a short one creeps along on ripples."""
        wide, long, tall = self.a.size
        front = self.a.v[:, 1].min()
        # a joint may lie a little ahead of the skin
        s = np.maximum((self.J[:, 1] - front) / long, 0)
        out = []
        for t in range(frames + 1):
            p = 2 * np.pi * beat * t / frames
            A = np.tile(np.eye(4), (self.n, 1, 1))
            if self.way != 'crawls' and wide > 0.75 * long:
                # wings of flesh: the tips move most, and the back edge follows the front
                side = self.J[:, 0] / (wide / 2)
                bend = np.degrees(reach * 1.6) * abs(side) ** 0.8 * np.sin(p - 2.2 * s) * np.sign(side)
                up = reach * wide / 2 * abs(side) ** 1.6 * np.sin(p - 2.2 * s) - 0.12 * reach * wide * np.sin(p)
                for k in range(self.n):
                    R = turn(0, 0, -bend[k])
                    A[k, :3, :3], A[k, :3, 3] = R, self.J[k] + [0, 0, up[k]] - R @ self.J[k]
            elif self.way != 'crawls' or long > 3.2 * wide:
                # the curve of the body, and the way it points at each place
                k_, size = (2 * np.pi * 1.1 * self.supple * self.snakes ** 0.5, self.snakes * reach * long * (0.25 + 0.75 * s ** 1.3)) if self.way != 'crawls' else (2 * np.pi * 1.5, reach * long * (0.55 + 0.45 * np.minimum(3 * s, 1)))
                x = size * np.sin(k_ * s - p)
                yaw = -np.degrees(np.arctan(size * k_ / long * np.cos(k_ * s - p)))
                x = x - x.mean()
                for k in range(self.n):
                    R = turn(0, yaw[k])
                    A[k, :3, :3], A[k, :3, 3] = R, self.J[k] + [x[k], 0, 0] - R @ self.J[k]
            else:
                low = np.exp(-self.J[:, 2] / (0.35 * tall))
                A[:, 1, 3] = reach * long * (0.35 * np.sin(4 * np.pi * s - 2 * p) * low + 0.5 * np.sin(p))
                A[:, 2, 3] = 0.25 * reach * long * (1 + np.sin(4 * np.pi * s - 2 * p + 1.5)) * (1 - low)
            out.append(A)
        return out

    def keyed(self, end, **keys):
        """Poses between keys such as neck={0: (0, 0), 8: (-20, 0), 24: (0, 0)}, each eased into the next."""
        out = []
        for t in range(end + 1):
            c = {}
            for name, key in keys.items():
                at = sorted(key)
                j = min(np.searchsorted(at, t, side='right'), len(at) - 1)
                a, b = at[j - 1], at[j]
                c[name] = mix(key[a], key[b], step((t - a) / (b - a)))
            free = c.pop('free', (0,))[0]
            for one in ('jaw', 'high', 'sway', 'rear', 'over', 'reach', 'ripple'):
                c[one] = c.pop(one, (0,))[0]
            c['bear'] = c.pop('bear', (1,))[0]
            c['hop'] = c['hop'][0] if 'hop' in c else None
            arm = c.pop('arms', (0, 0))
            c['limbs'] = self.feeling(0) if self.many else [arm if self.hangs(l) else (arm[0] * 0.6 + arm[1] * 0.4, 0) for l in self.limbs]
            c['feet'] = [((0, 0, 0), 0, free)] * len(self.legs)
            if self.way == 'crawls':
                # its front rises, the rest stays on the ground
                c['turn'] = np.array(c['turn']) * [0.25, 1, 1] if abs(c['turn'][2]) < 10 else c['turn']
                up, aside = c.get('tail', (0, 0))
                c['tail'] = max(0.3 * up, 0), aside
            out.append(self.calm(**c))
        return out

    def stroke(self, turned, size, lean, back, down, toes, glide=0, bank=0):
        """One moment of flight. turned: how many beats it has made: down fast and wide, up slower with the tips trailing, and the body
        rises as they go down. lean: how far it tips to its front. back, down, toes: where its feet are, as in place, however far it leans.
        glide: 1 holds the wings out."""
        p = 2 * np.pi * turned
        q = p + 0.35 * (1 - np.cos(p))
        beat, lift = (1 - glide) * np.sin(q), (1 - glide) * np.cos(q - 0.5) + glide * np.cos(0.5)
        gaze = -min(0.5 * lean, 36) - 1.5 * beat, -5 * bank
        # the feet hang from a body that leans
        back, down = np.cos(np.radians(lean)) * np.array([back, down]) + np.sin(np.radians(lean)) * np.array([-down, back])
        return self.calm(move=(0, 0, -0.10 * size / 45 * lift), turn=(lean + 2 * beat, -4 * bank, 9 * bank), neck=gaze, head=(-min(0.35 * lean, 25), -4 * bank, -5 * bank), tail=(self.trail(lean), 6 * bank), high=1, bear=0,
            wings=((1 - glide) * (12 + size * np.cos(q)) + glide * 9, 0.55 * size * beat + 7 * glide, 0.16 * self.folds * max(-beat, 0), 1), limbs=[(2 * beat, -0.6 * lean)] * len(self.limbs),
            feet=[((0, 0, 0), 0, 1)] * len(self.legs), hang=(1, back, down, toes - lean))

    def trail(self, lean):
        """How far a tail turns to point to its rear in the air."""
        if not self.tail:
            return 0
        way = self.ends[self.tail[-1]] - self.J[self.tail[0]]
        # its first joints turn less than its last ones
        return np.clip(1.5 * (-8 - lean - np.degrees(np.arctan2(way[2], max(way[1], 0)))), -100, 80)

    def crouch(self, push, end):
        """How its body gets ready to jump, and how it goes on until end. A heavy one goes deep, and on four legs it throws its chest up, so that its front feet leave first."""
        z, o = (0, 0, 0), (0, 0)
        low, back = (0.3, 0.12) if self.deep else (0.16, 0.05)
        chest = 0 if self.belly <= 0.1 * self.h else -24 if self.heavy and len(self.legs) == 4 else -9
        return self.keyed(end, move={0: z, push - 2: (0, back, -low), push + 5: (0, -0.05, 0.02), end: z}, turn={0: z, push - 3: (6, 0, 0), push + 5: (chest, 0, 0), push + 22: z}, neck={0: o, push - 3: (10, 0), push + 5: (-10, 0), push + 20: o})

    def settling(self, touch, end):
        """How its body comes down until its feet touch, and how it takes up its weight."""
        z, o = (0, 0, 0), (0, 0)
        low, chest = 0.26 if self.heavy else 0.14, -20 if self.heavy and len(self.legs) == 4 else -12
        return self.keyed(end, move={0: z, touch - 3: z, touch + 5: (0, 0, -low), end - 2: z}, turn={0: z, round(0.7 * touch): (chest, 0, 0), touch + 5: (5, 0, 0), end - 2: z}, neck={0: o, round(0.7 * touch): (8, 0), touch + 6: (-6 if self.heavy else -4, 0), end - 2: o})

    def carry(self, poses, ground, sky, share):
        """Sets how high it is in each pose so that its trunk rises evenly, however it leans and crouches meanwhile. ground, sky: the frames in
        which it is still or again on its feet and in which it hovers. share: how much of the way up it has made in each frame."""
        skin = [self.skin([self.pose(c | dict(high=0, feet=[((0, 0, 0), 0, 1)] * len(self.legs)))])[0, :, 2] for c in poses]
        # a belly that would lie in the ground is lifted out of it
        lift = np.array([max(-z[self.core].min(), 0) for z in skin])
        low = np.array([z[self.body].mean() for z in skin])
        start = low[ground] + lift[ground]
        for t, c in enumerate(poses):
            want = start + (low[sky] + self.cruise - start) * share[t] - low[t]
            aloft = step(1 - abs(t - sky) / 8)
            c['high'] = aloft + (1 - aloft) * max(want, lift[t]) / self.cruise if (t - ground) * (sky - ground) > 0 else 0

    def lets_go(self, poses, way):
        """When its feet leave the ground, 1, or come down on it, -1: when their hips are as far away as the legs reach. Those of a pair together."""
        free = [((0, 0, 0), 0, 1)] * len(self.legs)
        hips = []
        for c in poses:
            self.pose(c | dict(feet=free))
            hips.append(self.hips)
        # some legs stand nearly straight
        reach = lambda hip, l: np.linalg.norm(hip - self.ground(l, np.zeros(3), 25))
        far = np.array([[reach(hip, l) > max(0.985 * l['long'], 1.03 * reach(self.J[l['joints'][0]], l)) for hip, l in zip(at, self.legs)] for at in hips])
        # by the last frame on the ground, however far it bounces later
        when = [np.flatnonzero(far[:, i])[0 if way > 0 else -1] if far[:, i].any() else 0 for i in range(len(self.legs))]
        when = [(when[i] + when[j]) / 2 if j is not None else when[i] for i, j in enumerate(self.across)]
        for t, c in enumerate(poses):
            c['above'] = True
            c['feet'] = [((0, 0, 0), 25 * step((way * (t - at) + 7) / 5) if way > 0 else 0, step((way * (t - at) + 2) / 4)) for at in when]

    def flight(self):
        """name -> (poses, whether it loops, meters per second) of the clips in the air. All loops begin with the wings up."""
        # an insect beats fast, a bird slower and what is heavy or has four legs slowest
        beat = 8 if not self.folds else 24 if self.heavy or (len(self.legs) > 2 and not self.light) else 12
        lean = lambda less, least: float(np.clip(self.slope - less, least, 78))
        # the stiff wings of an insect pull on its small body
        gentle = 1 if self.folds else 0.88
        still = lambda t, more=1: self.stroke(t / beat, 32 * gentle * more, lean(30, 0), 0.25, 0.7, 45) | dict(wag=4, time=t / 48)
        ahead = lambda turned, size, lean, p, **more: self.stroke(turned, size, lean, 0.8, 0.25, 110, **more) | dict(wag=4, time=p)
        hover = [still(t) for t in range(49)]
        fast = max(round(0.75 * beat), 6)
        dash = [ahead(t / fast, 44 * gentle, lean(10, 14), t / (2 * fast)) for t in range(2 * fast + 1)]
        # some beats, and then it glides through a gentle bend
        beats = 3 if beat == 24 else 6
        end = beats * beat + (36 if self.folds else 0)
        fly = []
        for t in range(end + 1):
            out = step((t - beats * beat) / 10) * step((end - t) / 10)
            fly.append(ahead(min(t / beat, beats), 40 * gentle, lean(18, 8), t / end, glide=out, bank=out * np.sin(2 * np.pi * (t - beats * beat) / 36)))
        self.cruise = 0
        self.cruise = 0.5 * self.half - min(self.skin([self.pose(c)])[..., 2].min() for c in (hover + dash + fly)[::3])
        clips = {'Fly': (fly, True, 1.6 * 2 * self.half), 'Dash': (dash, True, 3.2 * 2 * self.half), 'Hover' if self.legs else 'Idle': (hover, True, 0)}
        if not self.legs:
            return clips
        # the first downstroke comes with the push, faster than in Hover, and the last beat ends as Hover begins
        push, beats = 14 if self.deep else 8, {8: 4, 12: 3, 24: 2}[beat]
        climb = round(0.88 * beat * beats)
        first = 2 * beats / climb - 1 / beat
        crouch = self.crouch(push, push + climb)
        turned = lambda t: (t - push) * (first + (1 / beat - first) * (t - push) / climb / 2)
        speed = [step((t - push + 3) / 5) * (1.05 - (t - push) / climb) * (1 + 0.3 * np.sin(2 * np.pi * turned(t))) for t in range(push + climb + 1)]
        up = []
        for t, c in enumerate(crouch):
            u = max(t - push, 0) / climb
            air = self.stroke(turned(max(t, push)), 32 * gentle * (1.3 - 0.3 * step(u / 0.6)), lean(30, 0), 0.25, 0.7, 45) | dict(wag=4, time=(t - push - climb) / 48)
            c = mix_pose(c | dict(wag=5), air, step((t - push - 3) / (0.5 * climb)))
            up.append(c | dict(time=air['time'], hang=air['hang'], wings=mix(self.rest, air['wings'], step((t + 1) / push))))
        self.carry(up, push - 3, push + climb, np.cumsum(speed) / sum(speed))
        self.lets_go(up, 1)
        # it brakes with its wings, comes down on its hind feet first and gives way
        touch, end = (28, 54) if self.heavy else (22, 38)
        sink = [step(t / 8) * (1 - 0.65 * step((t - 8) / (touch - 8))) * (t <= touch) for t in range(end + 1)]
        down = hover[-1 - RUN_UP['Land']:-1]
        for t, c in enumerate(self.settling(touch, end)):
            air = still(t, 1 + 0.3 * step(t / 12))
            c = mix_pose(air, c | dict(wag=5, time=t / 48), step(t / (0.7 * touch)))
            down.append(c | dict(time=t / 48, hang=air['hang'], wings=mix(air['wings'], self.rest, step((t - touch - 1) / (0.75 * (end - touch))))))
        self.carry(down[RUN_UP['Land']:], touch, 0, 1 - np.cumsum(sink) / sum(sink))
        self.lets_go(down[RUN_UP['Land']:], -1)
        return clips | {'TakeOff': (up, False, 0), 'Land': (down, False, 0)}

    def paced(self, frames):
        """How many frames a step takes: what is heavy is slow, and what is light quick."""
        return round(frames * PACE[self.weight])

    def clips(self):
        """name -> (poses, whether it loops, meters per second)"""
        o = (0, 0)
        z = (0, 0, 0)
        # wings that fold open and close around where they rest
        wing = lambda up, curl, fold: (up, curl, fold, 0) if self.folds else (up, curl, 0, 0)
        rest = self.rest
        out = {'Idle': (self.idle(), True, 0)}
        if self.many:
            # a wave of steps runs along its body
            for name, frames, stride, duty, lift in (('Crawl' if self.creeps else 'Walk', self.paced(24), 1.3, 0.68, 0.3), ('Dash' if self.creeps else 'Run', self.paced(13), 1.7, 0.55, 0.36)):
                poses, speed = self.gait(frames, stride, duty, lift, 0.05, 0)
                out[name] = poses, True, speed
        elif self.hops:
            out['Walk'] = self.hopping(self.paced(22), 0.16, 0.05, 7), True, 0.16 * self.a.size[1] * FPS / self.paced(22)
            out['Run'] = self.hopping(self.paced(17), 0.7, 0.2, 13), True, 0.7 * self.a.size[1] * FPS / self.paced(17)
        elif self.sole:
            for name, frames, far in (('Crawl', 48, 0.3), ('Dash', 26, 0.42)):
                frames = self.paced(frames)
                out[name] = self.glide(frames, 1 if name == 'Crawl' else 1.5), True, far * self.a.size[1] * FPS / frames
        elif self.legs:
            two = len(self.legs) == 2
            poses, speed = self.gait(self.paced(26), 1.0, 0.68 if self.heavy else 0.64, 0.16, 0.05, 0.03 if self.light else 0.012)
            out['Walk'] = poses, True, speed
            poses, speed = self.gait(self.paced(15), 1.7, 0.42, 0.26, 0.10, 0.05 if self.light else 0.035, 6 if two else 2)
            out['Run'] = poses, True, speed
        else:
            for name, frames, reach, far in () if self.way == 'flies' else ((('Swim', 40, 0.07, 0.6), ('Dash', 20, 0.1, 0.9)) if self.way == 'swims' else (('Crawl', 40, 0.06, 0.4), ('Dash', 22, 0.08, 0.5))):
                if self.a.size[0] > 0.75 * self.a.size[1] and self.way == 'swims':
                    reach *= 5
                frames = self.paced(frames)
                out[name] = self.wave(frames, reach), True, far * self.a.size[1] * FPS / frames
        if self.way == 'flies':
            out |= self.flight()
        # in water it darts at its prey
        lunge = 0.3 if self.legs else 0.5 if self.way == 'swims' else 0.2
        out['Attack'] = self.keyed(30, move={0: z, 9: (0, 0.6 * lunge, -0.10), 13: (0, -lunge, -0.06), 17: (0, -0.8 * lunge, -0.05), 30: z}, turn={0: z, 9: (-7, 0, 0), 13: (9, 0, 0), 17: (6, 0, 0), 30: z},
            wings={0: rest, 9: wing(50, 10, 0.45), 14: wing(-28 + 24 * self.folds, -14, 0.6), 30: rest}, neck={0: o, 9: (-22, 0), 13: (18, 0), 17: (12, 0), 30: o}, head={0: o, 9: (-14, 0), 13: (6, 0), 15: (8, 8), 18: (6, -8), 30: o}, tail={0: o, 9: (14, 0), 13: (-10, 0), 30: o}, jaw={0: (0,), 8: (12,), 12: (36,), 15: (1,), 30: (0,)}, arms={0: o, 9: (18, -35), 13: (4, 65), 17: (2, 55), 30: o}), False, 0
        out['Threat'] = self.keyed(56, move={0: z, 10: (0, 0.12 * lunge, -0.12), 18: (0, 0, 0.02), 42: (0, 0, 0.01), 56: z}, turn={0: z, 10: (4, 0, 0), 18: (-7, 0, 0), 24: (-6, 5, 2), 31: (-6, -5, -2), 38: (-6, 4, 1), 56: z},
            wings={0: rest, 10: wing(-5 + 20 * self.folds, -10, 0.9), 18: wing(48, 8, 0.15), 26: wing(36, -8, 0.2), 34: wing(48, 8, 0.15), 42: wing(40, 0, 0.2), 56: rest}, neck={0: o, 10: (14, 0), 18: (-18, 0), 42: (-14, 0), 56: o}, head={0: o, 10: (8, 0), 18: (-10, 0), 24: (-8, 10), 31: (-8, -10), 38: (-8, 8), 56: o}, tail={0: o, 18: (16, 0), 42: (12, 0), 56: o}, jaw={0: (0,), 10: (2,), 18: (32,), 26: (24,), 34: (32,), 42: (26,), 56: (0,)}, arms={0: o, 10: (4, -10), 18: (38, 30), 42: (34, 26), 56: o}), False, 0
        if self.proud:
            # it breathes in and rises, then throws its head forward and roars, and its wings and tail follow
            out['Threat'] = self.keyed(72, move={0: z, 14: (0, 0.10 * lunge, 0.02), 22: (0, -0.25 * lunge, -0.08), 48: (0, -0.2 * lunge, -0.07), 72: z}, turn={0: z, 14: (-8, 0, 0), 22: (2, 0, 0), 48: (0, 0, 0), 72: z}, spine={0: o, 14: (-5, 0), 22: (3, 0), 48: (2, 0), 72: o},
                wings={0: rest, 10: wing(14, 0, 0.9), 26: wing(46, 10, 0.1), 34: wing(36, -4, 0.15), 42: wing(44, 6, 0.1), 52: wing(38, 0, 0.2), 72: rest}, neck={0: o, 14: (-24, 0), 22: (14, 0), 28: (10, 8), 36: (10, -8), 44: (8, 4), 52: (4, 0), 72: o},
                head={0: o, 14: (12, 0), 22: (-14, 0), 28: (-12, 5), 36: (-12, -5), 48: (-10, 0), 72: o}, tail={0: o, 16: (6, 0), 30: (14, 16), 42: (12, -16), 54: (8, 6), 72: o}, jaw={0: (0,), 12: (4,), 15: (6,), 21: (36,), 28: (31,), 33: (36,), 40: (32,), 46: (34,), 56: (6,), 72: (0,)}), False, 0
        if self.many or self.worm:
            out |= self.reared()
        out['Hit'] = self.keyed(18, move={0: z, 3: (0.05, 0.14, -0.10), 18: z}, turn={0: z, 3: (-6, -9, 6), 9: (2, 3, -2), 18: z}, spine={0: o, 3: (-4, -8), 18: o}, wings={0: rest, 3: wing(45, 20, 0.5), 9: wing(-10 + 20 * self.folds, -10, 0.8), 18: rest}, neck={0: o, 3: (-16, 18), 9: (5, -5), 18: o}, tail={0: o, 4: (10, -30), 11: (0, 10), 18: o}, jaw={0: (0,), 3: (20,), 10: (4,), 18: (0,)}, arms={0: o, 3: (14, 20), 18: o}), False, 0
        if self.hops:
            out |= self.snapping()
        if self.sole and len(self.neck) > 2:
            out |= self.striking()
        # a tall body falls on its side, a flat one rolls on its back
        roll = {0: z, 5: (-6, -5, -6), 14: (3, 0, 40), 25: (0, 4, 182), 29: (0, 4, 174), 33: (0, 4, 178), 40: (0, 4, 178)} if self.flat else {0: z, 5: (-6, -5, -6), 14: (4, 0, 30), 23: (0, 4, 88), 27: (0, 4, 84), 31: (0, 4, 87), 40: (0, 4, 87)}
        fall = dict(turn=roll, move={0: z, 5: (0, 0.08, 0.02), 14: (0.02, 0.05, -0.25), 24: (0.05, 0.05, -0.35), 40: (0.05, 0.05, -0.35)}, neck={0: o, 5: (-20, 14), 20: (10, 0), 26: (4, 0), 40: (6, 0)},
            head={0: o, 5: (-10, 0), 20: (10, 0), 40: (8, 0)}, tail={0: o, 6: (10, 16), 24: (-3, -7), 40: (-6, -10)}, jaw={0: (0,), 5: (26,), 20: (8,), 28: (14,), 40: (12,)}, bear={0: (1,), 6: (1,), 22: (0,), 40: (0,)}, arms={0: o, 5: (20, 30), 22: (6, 14), 40: (6, 10)}, hang={0: (0, 0, 0, 0), 12: (0, 0, 0, 0), 26: (0.4, 0.1, 1.0, 25), 40: (0.4, 0.1, 1.0, 25)})
        if self.many:
            # it rears up and rolls over from the head on
            fall |= dict(turn={0: z, 40: z}, rear={0: (0,), 6: (22,), 16: (0,), 40: (0,)}, over={0: (0,), 5: (0,), 30: (1,), 40: (1,)})
        if self.way == 'flies':
            # its wings give up first, and it comes down on its belly between them, a little to one side
            down = 0 if self.kneels else 78
            # one that sat on its belly already hardly rears up and falls over to one side
            sat = self.kneels and self.belly < 0.05 * self.a.tall
            side = 4 + 5 * self.folds + 30 * sat
            fall |= dict(turn={0: z, 5: (-8 + 5 * sat, -5, -6), 16: (14 + 0.5 * down, 4, 10), 26: (down, 4 + 5 * self.folds, side), 40: (down, 4 + 5 * self.folds, side)},
                wings={0: rest, 6: wing(52, 20, 0.5), 18: wing(30, 30, 0.25), 27: wing(-14 * self.folds, -4, 0.45), 40: wing(-18 * self.folds, 0, 0.55)})
        if self.way == 'swims':
            # it turns over slowly and drifts up a little
            fall |= dict(turn={0: z, 5: (-6, -5, -6), 42: (3, 4, roll[40][2])}, move={0: z, 5: (0, 0.08, 0.02), 42: (0.05, 0.05, 0.15)})
        if self.way == 'flies' and not self.legs:
            # it stays in the air, and its wings keep it there
            hover = out['Idle'][0]
            for name in ('Attack', 'Threat', 'Hit'):
                poses, *rest_ = out[name]
                out[name] = [c | {k: hover[t % 48][k] for k in ('wings', 'high')} for t, c in enumerate(poses)], *rest_
            fall |= dict(wings={0: hover[0]['wings'], 6: (52, 20, 0, 1), 18: (30, 30, 0, 0), 27: (0, -4, 0, 0), 40: (0, 0, 0, 0)}, high={0: (1,), 5: (1,), 22: (0,), 48: (0,)})
        poses = self.keyed(48, **fall)
        middle = np.mean([l['goal'][1] for l in self.legs]) if self.legs else 0
        for t, c in enumerate(poses):
            # the legs give in one after the other, those on the side to which it falls first; on its belly they fold under it instead
            first = [1 + 2 * self.rank[l['joints'][0]] if self.many else 7 + 3 * (l['side'] <= 0) + 1.5 * self.row(l) for l in self.legs]
            out_ = step((t - 8) / 14) * min(self.belly / (0.3 * self.h), 1)
            c['feet'] = [((*np.multiply((0.4 * l['side'], 0.2) if l['goal'][1] > middle else (0.1 * l['side'], -0.3), out_), 0), 0, 0) if self.kneels else ((0, 0, 0), 0, step((t - at) / 7)) for l, at in zip(self.legs, first)]
        out['Death'] = poses, False, 0
        return out

    def hopping(self, frames, far, high, tip):
        """Hops of this many lengths of its body, each this high, in which it rocks by tip degrees. It stays where it lands until it leaves again."""
        poses, ground = [], 0.4
        for t in range(frames + 1):
            p = t / frames
            u = max(p - ground, 0) / (1 - ground)
            # the clip stays in place while the ground moves on evenly
            y = (p - step(0.5 * (u + u * u * (3 - 2 * u)))) * far * self.a.size[1] / self.h
            air = 4 * u * (1 - u)
            # back before it leaves, forward as it comes down
            rock = -tip * np.sin(np.pi * np.clip((p - 0.15) / 0.55, 0, 1)) + 0.8 * tip * np.sin(np.pi * np.clip((p - 0.7) / 0.3, 0, 1)) + 0.5 * tip * np.sin(np.pi * np.clip(p / 0.15, 0, 1))
            poses.append(self.calm(move=(0, y, 0), turn=(rock, 0, 0), hop=high * air, jaw=max(2.2 * tip * np.sin(np.pi * np.clip((p - 0.3) / 0.6, 0, 1)), 0), time=p))
        return poses

    def snapping(self):
        """What a box with a lid does: it rears up, leaps and snaps shut on what it caught, or claps its lid."""
        z, far = (0, 0, 0), self.a.size[1] / self.h
        bite = self.keyed(38, move={0: z, 9: (0, 0.10 * far, 0), 15: (0, -0.5 * far, 0), 26: (0, -0.5 * far, 0), 33: z, 38: z}, hop={0: (0,), 10: (0,), 13: (0.28,), 16: (0,), 26: (0,), 30: (0.07,), 33: (0,), 38: (0,)},
            turn={0: z, 9: (-17, 0, 0), 13: (-6, 0, 0), 16: (11, 0, 0), 19: (5, 11, 0), 22: (5, -11, 0), 25: (3, 6, 0), 30: (-5, 0, 0), 38: z}, jaw={0: (0,), 9: (34,), 14: (58,), 17: (-5,), 26: (-5,), 30: (8,), 38: (0,)}), False, 0
        warn = self.keyed(60, move={0: z, 60: z}, hop={0: (0,), 60: (0,)}, turn={0: z, 10: (5, 0, 0), 17: (-13, 0, 0), 25: (-11, 8, 5), 33: (-11, -8, -5), 41: (-11, 6, 4), 49: (3, 0, 0), 60: z},
            jaw={0: (0,), 10: (-5,), 17: (55,), 22: (12,), 26: (52,), 31: (12,), 35: (52,), 42: (40,), 49: (-5,), 60: (0,)}), False, 0
        hit = self.keyed(20, move={0: z, 4: (0, 0.12 * far, 0), 20: z}, hop={0: (0,), 2: (0.04,), 5: (0,), 20: (0,)}, turn={0: z, 4: (-14, -8, 7), 11: (5, 2, -2), 20: z}, jaw={0: (0,), 4: (30,), 9: (-4,), 20: (0,)}), False, 0
        return {'Attack': bite, 'Threat': warn, 'Hit': hit}

    def glide(self, frames, much):
        """It slides on the waves of its sole, its neck swings from side to side, and what it carries rocks a little later."""
        poses = []
        for t in range(frames + 1):
            p = t / frames
            s = lambda late=0, beats=1: np.sin(2 * np.pi * (beats * p - late))
            poses.append(self.calm(move=(0, 0.03 * much * s(), 0), ripple=0.018, time=2 * p, load=(2.2 * much * s(0.2, 2), 1.5 * s(0.25), 3.5 * much * s(0.3)),
                neck=(5 * much * s(0.1, 2) + 8 * (much - 1), 24 * s()), head=(-4 * much * s(0.1, 2) - 6 * (much - 1), -19 * s(0.06), 3 * s()), reach=0.12 * (much - 1) + 0.07 * much * s(0.1, 2), tail=(0, 8 * s(0.4))))
        return poses

    def striking(self):
        """A long neck on a body that stays put: it coils and shoots forward, or rises and sways."""
        o, z = (0, 0), (0, 0, 0)
        bite = self.keyed(38, move={0: z, 11: (0, 0.07, 0), 15: (0, -0.16, 0), 20: (0, -0.14, 0), 38: z}, turn={0: z, 38: z}, load={0: z, 11: (-4, 0, 0), 16: (5, 0, 0), 23: (-1.5, 0, 0), 38: z}, reach={0: (0,), 5: (-0.08,), 11: (-0.34,), 15: (0.9,), 18: (0.84,), 38: (0,)},
            head={0: o, 11: (-10, 0), 14: (-16, 0), 17: (6, 0), 19: (4, 10), 22: (2, -10), 38: o}, jaw={0: (0,), 10: (14,), 14: (48,), 17: (2,), 24: (2,), 38: (0,)}), False, 0
        warn = self.keyed(64, move={0: z, 14: (0, 0.06, 0), 50: (0, 0.06, 0), 64: z}, turn={0: z, 64: z}, load={0: z, 14: (-3, 0, 0), 26: (-3, 0, 3), 38: (-3, 0, -3), 50: (-2, 0, 1), 64: z}, reach={0: (0,), 14: (-0.3,), 50: (-0.26,), 64: (0,)},
            neck={0: o, 14: o, 24: (0, 24), 36: (0, -24), 47: (0, 12), 64: o}, head={0: o, 14: (-6, 0), 24: (-6, -14), 36: (-6, 14), 47: (-6, -6), 64: o}, jaw={0: (0,), 12: (4,), 18: (44,), 46: (38,), 54: (8,), 64: (0,)}), False, 0
        return {'Attack': bite, 'Threat': warn}

    def reared(self):
        """What one on many legs does with its front half off the ground: it draws back and strikes, or stands and sways."""
        o, z = (0, 0), (0, 0, 0)
        bite = self.keyed(34, move={0: z, 10: (0, 0.5, 0.05), 14: (0, -0.9, -0.1), 18: (0, -0.8, -0.1), 34: z}, turn={0: z, 34: z}, rear={0: (0,), 10: (38,), 14: (6,), 18: (4,), 34: (0,)},
            neck={0: o, 10: (14, 0), 14: (-4, 0), 34: o}, head={0: o, 10: (10, 0), 14: (4, 0), 16: (4, 10), 19: (4, -10), 34: o}, tail={0: o, 10: (10, 0), 14: (-4, 0), 34: o}, jaw={0: (0,), 9: (14,), 13: (36,), 16: (2,), 34: (0,)}), False, 0
        warn = self.keyed(72, move={0: z, 14: (0, 0.35, 0.05), 54: (0, 0.35, 0.05), 72: z}, turn={0: z, 72: z}, rear={0: (0,), 16: (48,), 22: (43,), 54: (45,), 72: (0,)},
            neck={0: o, 16: (18, 0), 26: (16, 14), 38: (16, -14), 48: (16, 8), 56: (12, 0), 72: o}, head={0: o, 16: (16, 0), 26: (14, 10), 38: (14, -10), 54: (14, 0), 72: o}, tail={0: o, 16: (12, 0), 30: (12, 12), 42: (12, -12), 72: o}, jaw={0: (0,), 14: (5,), 20: (32,), 28: (18,), 34: (32,), 42: (20,), 50: (30,), 72: (0,)}), False, 0
        for poses, *_ in (bite, warn):
            for t, c in enumerate(poses):
                # they begin and end as in its Idle
                c['limbs'] = self.feeling(t / (len(poses) - 1), 0.6 * c['rear'])
                for i, l in enumerate(self.legs):
                    # the legs it lifts first let go first, and feel around in the air
                    rank = self.rank[l['joints'][0]]
                    free = step(c['rear'] / 9 - 0.4 - 0.5 * rank) if rank < self.rows / 2 - 0.4 else 0
                    c['feet'][i] = (0, 0.12 * np.sin(2 * np.pi * (t / 14 - LAG * rank + 0.5 * (l['side'] > 0))) * free, 0), 0, free
        return {'Attack': bite, 'Threat': warn}

    def idle(self):
        """It breathes. One on two legs with a long neck looks around like a bird, a big flyer looks down on everything."""
        o, z = (0, 0), (0, 0, 0)
        frames, breaths, deep, poses = 72, 1, 1, [self.calm() for _ in range(73)]
        if self.alert:
            frames, breaths = 96, 2
            poses = self.keyed(96, move={0: z, 14: z, 30: (0.05, 0, -0.01), 50: (0.05, 0, -0.01), 66: (-0.05, 0, -0.01), 82: (-0.05, 0, -0.01), 96: z}, turn={0: z, 14: z, 30: (0, 3, 2), 50: (1, 3, 2), 66: (-1, -3, -2), 82: (0, -3, -2), 96: z},
                neck={0: o, 8: o, 13: (-6, 22), 44: (-4, 24), 50: (6, -20), 78: (4, -22), 86: o, 96: o}, head={0: z, 7: z, 11: (0, 12, 0), 24: (0, 12, 0), 28: (3, 12, 16), 42: (3, 12, 16), 48: (-4, -12, 0), 60: (-4, -12, 0), 64: (2, -14, -14), 76: (2, -14, -14), 84: z, 96: z},
                tail={0: o, 20: (0, -6), 36: (2, -12), 60: (0, 12), 80: (2, 12), 96: o}, arms={0: o, 28: o, 31: (0, 10), 35: (0, 2), 38: (0, 9), 44: o, 96: o}, jaw={0: (0,), 62: (0,), 66: (8,), 72: (0,), 96: (0,)})
        elif self.proud:
            frames, breaths, deep = 144, 2, 2
            shrug = np.add(self.rest, (10, 6, -0.12, 0))
            poses = self.keyed(144, turn={0: z, 40: (-2, 2, 0), 100: (-2, -2, 0), 144: z}, neck={0: o, 22: (-9, 0), 34: (-9, 0), 54: (-8, 20), 74: (-7, 20), 100: (-10, -20), 118: (-10, -20), 144: o},
                head={0: o, 22: (7, 0), 30: (7, 0), 46: (7, 14), 74: (6, 14), 92: (8, -14), 118: (8, -14), 144: o}, tail={0: o, 44: (3, 16), 98: (2, -16), 144: o}, wings={0: self.rest, 74: self.rest, 81: shrug, 86: self.rest, 92: shrug, 102: self.rest, 144: self.rest})
        for t, c in enumerate(poses):
            b = 2 * np.pi * breaths * t / frames
            c['move'] = np.add(c['move'], (0, 0, -0.012 * deep * (1 - np.cos(b))))
            c['spine'] = np.add(c['spine'], (0.6 * deep * np.sin(b), 0))
            c['jaw'] += 1.5 * (1 - np.cos(b))
            c.update(wag=5, time=t / frames)
            if self.many:
                c['sway'] = 2.5
                c['limbs'] = self.feeling(t / frames)
            if not (self.alert or self.proud):
                c.update(neck=(1.5 * np.sin(b), 5 * np.sin(b)), head=(0, 4 * np.sin(b)))
                if not self.many:
                    c['limbs'] = [(2.5 * np.sin(b), 2 * np.sin(b))] * len(self.limbs)
        return poses

    def hanging(self):
        """The parts that swing by their own weight."""
        return [p for p in [self.tail, *(p.joints for p in self.limbs + self.bits)] if len(p) and p[0] in self.loose]

    def tops(self):
        return [[k] for k in self.wings if self.a.par[k] not in self.wings]

    def lay(self, pose, chains):
        to_ground(pose, chains, self.a.below, self.a.path, self.J, self.a.v, self.a.w)

    def at_rest(self, n):
        """How far everything has come to rest in each frame of a death."""
        return step((np.arange(n) - 30) / 12)

    def fall_smoothly(self, was, A, chains):
        """Each frame was laid on the ground by itself, and joints that could turn either way would twitch: evens out over time what that
        added to the frames as they were."""
        near = np.exp(-0.5 * (np.arange(-6, 7) / 2.5) ** 2)
        near /= near.sum()
        out = A.copy()
        for k in [k for k in self.order if any(k in self.a.below(chain[0]) for chain, _ in chains)]:
            p = self.a.par[k]
            before, after = (np.linalg.inv(B[:, p]) @ B[:, k] for B in (was, A))
            more = np.pad(after[:, :3, :3] @ before[:, :3, :3].swapaxes(1, 2), ((6, 6), (0, 0), (0, 0)), 'edge')
            u, _, w = np.linalg.svd(np.stack([np.tensordot(near, more[t:t + 13], 1) for t in range(len(A))]))
            M = before.copy()
            M[:, :3, :3] = u @ w @ before[:, :3, :3]
            M[:, :3, 3] += (before[:, :3, :3] - M[:, :3, :3]) @ self.J[k]
            out[:, k] = out[:, p] @ M
        return out

    def ease_tail(self, A, loops):
        """A tail that turns faster than FLICK in some joint takes a few frames more for it."""
        if not self.tail:
            return A
        ids = [k for k in self.order if k in self.a.below(self.tail[0])]
        n = len(A) - 1 if loops else len(A)
        R = A[:n, [self.a.par[k] for k in ids], :3, :3].swapaxes(-1, -2) @ A[:n, ids, :3, :3]
        for _ in range(300):
            after = np.roll(R, -1, 0)
            fast = np.degrees(np.arccos(np.clip((np.einsum('tkab,tkab->tk', R, after) - 1) / 2, -1, 1))) > FLICK
            # one that doesn't loop begins and ends as it did
            fast[-1:] &= loops
            if not fast.any():
                break
            near = sum(np.roll(fast, i, 0) for i in (-1, 0, 1, 2)) > 0
            if not loops:
                near[[0, -1]] = False
            u, _, w = np.linalg.svd(0.25 * np.roll(R, 1, 0) + 0.5 * R + 0.25 * after)
            R = np.where(near[..., None, None], u @ w, R)
        out = A.copy()
        for i, k in enumerate(ids):
            M = np.tile(np.eye(4), (n, 1, 1))
            M[:, :3, :3], M[:, :3, 3] = R[:, i], self.J[k] - R[:, i] @ self.J[k]
            out[:n, k] = out[:n, self.a.par[k]] @ M
        if loops:
            out[-1] = out[0]
        return out

    def collapse(self, A, poses):
        """The body comes to lie on the ground, and then all that hangs from it."""
        t = np.arange(len(A))
        fallen, limp = step((t - 8) / 12), step((t - 12) / 14)
        low = self.skin(A, self.body)[..., 2].min(1)
        A[:, :, 2, 3] += (np.maximum(-low, 0) * (1 - fallen) - low * fallen)[:, None]
        if self.kneels:
            # its legs fold under it as it comes down
            for pose, c in zip(A, poses):
                for leg, (off, tip, free) in zip(self.legs, c['feet']):
                    self.place(pose, leg, np.array(off) * self.h, tip, free, c['hang'])
        A = self.swing(A, False, limp, self.at_rest(len(A)))
        # legs that point up from a body on its back stay up, and those of one on its belly stand beside it
        side = not self.flat and self.way != 'flies'
        falls = [(self.neck, 0.8)] * (self.neck[:1] not in ([], [self.a.root])) + [(p, 0.5 if p is self.tail else 0.3) for p in self.hanging()] + [(l['joints'], 0.3 * side) for l in self.legs] + [(k, 0.6 * self.folds) for k in self.tops()]
        was = A.copy()
        for pose, much in zip(A, limp):
            self.lay(pose, [(joints, much * fall) for joints, fall in falls])
        A = self.ease_tail(self.fall_smoothly(was, A, falls), False)
        # what still lies in the ground lifts the whole body, a little before it would
        low = self.skin(A)[..., 2].min(1)
        up = np.maximum(-low, 0)
        up = np.maximum(up, np.convolve(np.pad(up, 2, 'edge'), [0.1, 0.2, 0.4, 0.2, 0.1], 'valid'))
        A[:, :, 2, 3] += (up * (1 - limp) - low * limp)[:, None]
        return A

    def lead_over(self, A, to, n=10):
        """The last frames of a clip lead to the pose with which the next one begins: each joint goes on as it did and makes up for what is missing in the end."""
        s = step(np.arange(1, n + 1) / n)
        was, out = A[-n:].copy(), A[-n:]
        for k in self.order:
            p, J = self.a.par[k], self.J[k]
            M, end = (was[:, k], to[k]) if p < 0 else (np.linalg.inv(was[:, p]) @ was[:, k], np.linalg.inv(to[p]) @ to[k])
            more = (1 - s)[:, None, None] * np.eye(3) + s[:, None, None] * (end[:3, :3] @ M[-1, :3, :3].T)
            u, _, w = np.linalg.svd(more)
            at = M[:, :3, :3] @ J + M[:, :3, 3]
            at = at + s[:, None] * (end[:3, :3] @ J + end[:3, 3] - at[-1])
            new = M.copy()
            new[:, :3, :3] = u @ w @ M[:, :3, :3]
            new[:, :3, 3] = at - new[:, :3, :3] @ J
            out[:, k] = new if p < 0 else out[:, p] @ new

    def deliver(self):
        """name -> (transforms per frame, skin per frame, speed, the most a foot misses its place in meters, loops)"""
        made = {}
        for name, (poses, loops, speed) in self.clips().items():
            A, miss, self.miss = [], 0, 0
            for c in poses:
                A.append(self.pose(c) if isinstance(c, dict) else c)
                miss = max(miss, self.miss)
            A = np.array(A)
            if name == 'Death' and self.way != 'swims':
                A = self.collapse(A, poses)
            else:
                if self.way != 'swims':
                    A[:, :, 2, 3] += np.maximum(-self.skin(A, self.core)[..., 2].min(1), 0)[:, None]
                still = np.zeros(len(A))
                A = self.swing(A, loops, still, self.at_rest(len(A)) if name == 'Death' else still)
                if self.way != 'swims':
                    for pose in A[:-1] if loops else A:
                        self.lay(pose, [(p, 0) for p in self.hanging() + self.tops()])
                    A[-1] = A[0] if loops else A[-1]
            if name != 'Death':
                A = self.ease_tail(A, loops)
            A = A[RUN_UP.get(name, 0):]
            if name in LEADS:
                self.lead_over(A, made[LEADS[name]][0][0])
                A = self.ease_tail(A, loops)
            P = self.skin(A)
            made[name] = A, P, speed, miss, loops
        return made
