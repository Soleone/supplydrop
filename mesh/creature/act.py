"""Moves for a creature of any shape. They are written for what its parts do, as anatomy.py found them (feet, head, tail, arms), in lengths
of its own legs, so no clip knows which animal it is on. What hangs loose swings by its own weight.
Units: degrees, and leg lengths for distances. The creature faces -Y, so its left is +X."""
import numpy as np
from weights import step
FPS = 24

unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)

def turn(pitch, yaw=0, roll=0):
    """Pitch + is nose down, yaw + is to its left, roll + falls on its left side."""
    p, y, r = np.radians([pitch, yaw, roll])
    c, s = np.cos, np.sin
    return np.array([[c(y), -s(y), 0], [s(y), c(y), 0], [0, 0, 1]]) @ np.array([[1, 0, 0], [0, c(p), -s(p)], [0, s(p), c(p)]]) @ np.array([[c(r), 0, s(r)], [0, 1, 0], [-s(r), 0, c(r)]])

def between(a, b):
    """The smallest turn that takes direction a to b."""
    a, b = unit(a), unit(b)
    x, c = np.cross(a, b), a @ b
    if c < -0.9999:
        return turn(180) if abs(a[0]) < 0.9 else turn(0, 180)
    k = np.array([[0, -x[2], x[1]], [x[2], 0, -x[0]], [-x[1], x[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)

def reach(line, goal, bow):
    """The joints of a limb with its end at goal, bent the way it bends at rest. line: where they would be if it stayed stiff."""
    long = np.linalg.norm(np.diff(line, axis=0), axis=1)
    want = goal - line[0]
    far = np.linalg.norm(want)
    if far > 0.999 * long.sum():
        at = np.r_[0, np.cumsum(long)] / long.sum()
        return line[0] + np.outer(at, unit(want) * long.sum())
    # turned towards the goal as a whole first, then with a little bend for a straight one to fold along
    R = between(line[-1] - line[0], want)
    x = line[0] + (line - line[0]) @ R.T
    x[1:-1] += 0.05 * long.sum() * (R @ bow)
    floor = min(line[0, 2], goal[2])
    for _ in range(24):
        x[-1] = goal
        for i in range(len(x) - 2, -1, -1):
            x[i] = x[i + 1] + unit(x[i] - x[i + 1]) * long[i]
            if i and x[i, 2] < floor:
                x[i, 2] = floor
        x[0] = line[0]
        for i in range(len(x) - 1):
            x[i + 1] = x[i] + unit(x[i + 1] - x[i]) * long[i]
            if i + 1 < len(x) - 1 and x[i + 1, 2] < floor:
                x[i + 1, 2] = floor
    return x

class Mover:

    def __init__(self, a, way=None, jaw=None, yaw=0):
        """way: walks, crawls, swims or flies. What stands on legs walks unless told otherwise. jaw: the joint that opens its mouth, if it has one. yaw: how far its head is turned."""
        self.jaw, self.side = jaw, turn(0, yaw)
        self.way = way or ('walks' if a.legs else 'crawls')
        if self.way != 'walks' and (self.way != 'flies' or len(a.legs) < 2):
            a.release_legs()
        if self.way == 'crawls':
            # its sole lies on the ground and is part of the body
            a.parts = [p for p in a.parts if p.kind not in ('limb', 'bit') or a.at[p.joints[-1], 2] > 0.2 * a.tall]
        self.a, self.J, self.n = a, a.at, len(a.at)
        self.order = [i for i in a.below(a.root)]
        kinds = {kind: [p for p in a.parts if p.kind == kind] for kind in ('head', 'tail', 'limb', 'bit')}
        self.neck = kinds['head'][0].joints if kinds['head'] else []
        self.tail = kinds['tail'][0].joints if kinds['tail'] else []
        self.limbs, self.bits = kinds['limb'], kinds['bit']
        path = a.path(self.neck[0]) if self.neck else []
        # the part of the trunk between the hips and the neck
        self.spine = [k for k in path[1:] if k not in self.neck]
        self.wings, self.raised = self.spread() if self.way == 'flies' else ({}, 0)
        self.limbs, self.bits = ([p for p in parts if not self.wings.keys() & p.joints] for parts in (self.limbs, self.bits))
        self.legs = []
        for leg in a.legs:
            line = self.J[leg.joints]
            # the first joint near the ground is the ankle; what follows is the foot, which lies flat
            k = next((i for i in range(2, len(line)) if line[i, 2] < 0.25 * line[0, 2]), len(line) - 1)
            # or the one where a heel leaves it
            low = [i for i, j in enumerate(leg.joints[:k]) if i and any(kid != leg.joints[i + 1] for kid in a.kids[j]) and line[i, 2] < 0.4 * line[0, 2]]
            k = min(low, default=k)
            # skin at the height of the foot doesn't bend with the shin, or it would sink into the ground
            shin = [j for j in a.below(leg.joints[0]) if j not in a.below(leg.joints[k])]
            sole = step(1.5 - a.v[:, 2] / max(line[k, 2], 0.02 * a.size.max()))
            a.w[:, leg.joints[k]] += sole * a.w[:, shin].sum(1)
            a.w[:, shin] *= 1 - sole[:, None]
            foot = np.flatnonzero(a.w[:, a.below(leg.joints[k])].sum(1) > 0.5)
            if not len(foot):
                foot = np.argsort(np.linalg.norm(a.v - line[k], axis=1))[:20]
            way = unit(line[k] - line[0])
            off = line[:k + 1] - line[0]
            off = off - np.outer(off @ way, way)
            bow = off[np.linalg.norm(off, axis=1).argmax()]
            bow = unit(bow) if np.linalg.norm(bow) > 0.02 * np.linalg.norm(line[k] - line[0]) else np.array([0, -1.0, 0])
            self.legs.append(dict(joints=leg.joints, k=k, foot=foot, bow=bow, side=leg.side, goal=line[k], long=np.linalg.norm(np.diff(line[:k + 1], axis=0), axis=1).sum()))
        self.still = self.settle()
        self.h = np.median([self.J[l['joints'][0], 2] for l in self.legs]) if self.legs else 0.4 * a.size.max()
        # what it turns about: above its feet
        feet = np.mean([l['goal'] for l in self.legs], 0) if self.legs else a.v.mean(0)
        self.pivot = np.array([0, feet[1], self.h])
        # how hard each joint is pulled to its place and how much of its speed it keeps: muscles hold an arm, a tail swings
        ground_bit = lambda p: self.way == 'walks' and a.under[p.joints[0]].any() and a.v[a.under[p.joints[0]], 2].min() < 0.025 * a.size.max()
        self.loose = {k: how for kind, how, parts in (('tail', (0.4, 0.45), kinds['tail']), ('limb', (0.7, 0.2), self.limbs), ('bit', (0.7, 0.2), self.bits)) for p in parts if kind != 'bit' or (self.long(p) > 0.15 * a.size.max() and not ground_bit(p)) for k in p.joints}
        self.ends = {k: self.J[a.kids[k]].mean(0) if a.kids[k] else self.tip(k) for k in range(self.n)}
        self.thick = {k: self.around(k) for k in range(self.n)}
        fixed = [k for k in range(self.n) if k not in self.wings and not any(k in a.below(j) for j in self.loose) and not any(k in a.below(l['joints'][0]) for l in self.legs)]
        self.core = a.w[:, fixed].sum(1) > 0.6
        body = a.v[self.core]
        self.belly = body[:, 2].min()
        wide, long, tall = np.ptp(body, 0)
        self.flat, self.upright = wide > 0.95 * tall, tall > long or (self.way == 'flies' and self.belly < 0.15 * tall)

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
        self.half = half
        near = [self.J[k, 2] for k, u in out.items() if u < 0.3]
        self.shoulder = np.median(near) if near else self.J[a.root, 2]
        # how far they are raised as they were modelled
        far = np.array([self.J[k] for k, u in out.items() if u > 0.5]).reshape(-1, 3)
        return out, np.degrees(np.arctan2(far[:, 2] - self.shoulder, abs(far[:, 0]) - self.begin)).mean() if len(far) else 0

    def flap(self, A, up, curl):
        """Turns the wings about where they begin, up from level by some degrees, and their tips by curl more."""
        u = np.linspace(0, 1, 65)
        way = np.radians(up - self.raised + curl * u)
        along = np.r_[0, np.cumsum((np.cos(way[1:]) + np.cos(way[:-1])) / 128)], np.r_[0, np.cumsum((np.sin(way[1:]) + np.sin(way[:-1])) / 128)]
        long = self.half - self.begin
        for k, at in self.wings.items():
            side, p = np.sign(self.J[k, 0]), self.a.par[k]
            while p in self.wings:
                p = self.a.par[p]
            R = turn(0, 0, -side * (up - self.raised + curl * at))
            base = [side * (self.begin + long * np.interp(at, u, along[0])), 0, self.shoulder + long * np.interp(at, u, along[1])]
            M = np.eye(4)
            M[:3, :3], M[:3, 3] = R, base - R @ [side * (self.begin + long * at), 0, self.shoulder]
            A[k] = A[max(p, 0)] @ M

    def settle(self):
        """Leaves each point of the skin to the four joints that move it most. Those inside the body that never bend by themselves count as
        the one they follow, or they would take the place of joints that do. Returns them."""
        a = self.a
        bend = {a.root, self.jaw, *self.spine, *self.neck, *self.tail, *self.wings} | {k for part in a.legs + self.limbs + self.bits for k in part.joints}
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
        each leg where its foot goes from its place, how far it tips and whether it lets go; limbs: (raise, swing) of each; jaw: how far it opens."""
        J, A = self.J, np.tile(np.eye(4), (self.n, 1, 1))
        g = {k: np.eye(3) for k in range(self.n)}
        for part, (pitch, yaw) in ((self.spine, c['spine']), (self.neck, c['neck'])):
            for k in part:
                g[k] = turn(pitch / len(part), yaw / len(part))
        if self.neck:
            g[self.neck[-1]] = turn(*c['head']) @ g[self.neck[-1]]
        for i, k in enumerate(self.tail):
            wave = c['wag'] * np.sin(2 * np.pi * (c['time'] - 0.12 * i)) * (i + 1) / len(self.tail)
            g[k] = turn(c['tail'][0] / len(self.tail), c['tail'][1] / len(self.tail) + wave)
        for limb, (up, swing) in zip(self.limbs, c['limbs']):
            for i, k in enumerate(limb.joints):
                share = 1 if i == 0 else 0.35
                g[k] = turn(-swing * share, 0, -limb.side * up * share)
        if self.jaw is not None:
            g[self.jaw] = self.side @ turn(c['jaw']) @ self.side.T
        R = turn(*c['turn'])
        for k in self.order:
            if k == self.a.root:
                A[k, :3, :3] = R
                A[k, :3, 3] = self.pivot + np.array(c['move']) * self.h - R @ self.pivot
            else:
                M = np.eye(4)
                M[:3, :3], M[:3, 3] = g[k], J[k] - g[k] @ J[k]
                A[k] = A[self.a.par[k]] @ M
        if self.wings:
            self.flap(A, *c['wings'])
        A[:, :3, 3] += self.pulled(A, c['feet'])
        self.miss = 0
        for leg, (off, tip, free) in zip(self.legs, c['feet']):
            self.place(A, leg, np.array(off) * self.h, tip, free)
        return A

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

    def place(self, A, leg, off, tip, free):
        """Bends a leg so that its foot stands where it should. free: how far it hangs from the body instead."""
        ids, k, J = leg['joints'], leg['k'], self.J
        stiff = A[self.a.par[ids[0]]].copy() if self.a.par[ids[0]] >= 0 else A[ids[0]].copy()
        at = lambda j: stiff[:3, :3] @ J[j] + stiff[:3, 3]
        line = np.array([at(j) for j in ids[:k + 1]])
        flat = turn(tip)
        goal = (1 - free) * self.ground(leg, off, tip) + free * line[-1]
        x = reach(line, goal, stiff[:3, :3] @ leg['bow']) if k else line
        if free < 0.5:
            self.miss = max(self.miss, np.linalg.norm(x[-1] - goal))
        R = stiff[:3, :3]
        for i, j in enumerate(ids[:k]):
            R = between(R @ (J[ids[i + 1]] - J[j]), x[i + 1] - x[i]) @ R
            self.set(A, j, R, x[i])
        # the foot keeps its own way up
        loose = stiff[:3, :3]
        u, _, w = np.linalg.svd((1 - free) * flat + free * loose)
        self.set(A, ids[k], u @ w, x[-1])
        for j in ids:
            for kid in self.a.kids[j]:
                if kid not in ids[:k + 1]:
                    self.follow(A, kid)

    def set(self, A, j, R, place):
        A[j, :3, :3], A[j, :3, 3] = R, place - R @ self.J[j]

    def follow(self, A, j):
        A[j] = A[self.a.par[j]]
        for kid in self.a.kids[j]:
            self.follow(A, kid)

    def swing(self, frames, loops, limp, loose=None):
        """Lets loose ends lag behind the body and swing past it, each joint pulled to where the pose wants it, and lie on the ground
        instead of in it. limp: for each frame, how far everything that hangs from the body has given up and falls."""
        A = np.array(frames)
        rounds = 3 if loops else 1
        loose = self.loose if loose is None else loose
        legs = {k for l in self.legs for k in self.a.below(l['joints'][0])}
        bits = {k for p in self.bits for k in p.joints}
        now = {k: A[0, k, :3, :3] @ self.ends[k] + A[0, k, :3, 3] for k in loose}
        speed = {k: np.zeros(3) for k in now}
        out = A.copy()
        n = len(A) - 1 if loops else len(A)
        for t in range(rounds * n):
            f = t % n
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
                gone = limp[f] * (0.25 if self.flat and k in legs else 0.4 if k in legs else 0.15 if k in bits else 1)
                M = B[p] @ np.linalg.inv(A[f, p]) @ A[f, k]
                o, want = M[:3, :3] @ self.J[k] + M[:3, 3], M[:3, :3] @ self.ends[k] + M[:3, 3]
                long = np.linalg.norm(want - o)
                speed[k] = drag * speed[k] + pull * (1 - 0.85 * gone) * (want - now[k]) - [0, 0, 0.09 * gone * long]
                now[k] = now[k] + speed[k]
                # its skin stays above the ground
                floor = min(self.thick[k], self.ends[k][2]) if gone < 0.01 else self.thick[k]
                way = unit(now[k] - o) * long
                if o[2] + way[2] < floor:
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
        return dict(move=(0, 0, 0), turn=(0, 0, 0), spine=(0, 0), neck=(0, 0), head=(0, 0), tail=(0, 0), wag=0, time=0, jaw=0, wings=(self.raised, 0), limbs=[(0, 0)] * len(self.limbs),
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
        start = []
        for l in self.legs:
            row = self.row(l)
            if len(self.legs) == 3:
                start.append(sorted(range(3), key=lambda i: self.legs[i]['goal'][0]).index(self.legs.index(l)) / 3)
            else:
                # four legs walk in four beats and trot in two, six and more go in tripods
                start.append((0.5 * (l['side'] > 0) + row * (0.25 if rows == 2 and duty > 0.55 else 0.5 if rows == 2 else 0.5 + 0.06)) % 1)
        poses = []
        beats = 2 if len(self.legs) != 3 else 3
        two = len(self.legs) == 2
        for t in range(frames + 1):
            p = t / frames
            feet, on = [], 0
            for l, s, y0 in zip(self.legs, start, drawn):
                q = (p + s) % 1
                if q < duty:
                    y, z, tip = half * (2 * q / duty - 1), 0, 22 * step((q / duty - 0.75) / 0.25)
                    on += l['side']
                else:
                    u = (q - duty) / (1 - duty)
                    # leaves and lands at the speed of the ground
                    back = half * (1 - 2 * (u * u * (3 - 2 * u)))
                    y = back + 2 * half / duty * (1 - duty) * (u * (1 - u) ** 2 - u * u * (1 - u))
                    z, tip = lift * np.sin(np.pi * u), 22 + 28 * np.sin(np.pi * min(u * 1.6, 1)) - 26 * step(u / 0.9)
                feet.append(((0, y0 + y, z), tip, 0))
            wave = np.sin(2 * np.pi * p)
            up = np.cos(2 * np.pi * beats * p)
            # over the feet that stand, when there are only two
            sway = 0.09 * wave if two else 0.02 * wave
            arms = [(0, (26 if duty > 0.55 else 40) * np.sin(2 * np.pi * (p + (0.5 if limb.side > 0 else 0)))) if self.hangs(limb) else (4 * up, 0) for limb in self.limbs]
            poses.append(self.calm(move=(-sway, 0, -low + bob * up), turn=(lean + 1.2 * up, 4 * wave if two else 1.5 * wave, 2.5 * wave), spine=(0, -4 * wave), neck=(-0.7 * lean, 3 * wave),
                head=(-2 * up, 0), wag=5, time=p, limbs=arms, feet=feet))
        return poses, stride * self.h * FPS / frames

    def hangs(self, limb):
        way = unit(self.ends[limb.joints[-1]] - self.J[limb.joints[0]])
        return way[2] < -0.45

    def wave(self, frames, reach, beat=1):
        """Moves without legs: waves run through the whole body from its front to its back, whatever its bones are.
        A long one winds from side to side, a flat wide one beats its sides, and a short one creeps along on ripples."""
        wide, long, tall = self.a.size
        front = self.a.v[:, 1].min()
        s = (self.J[:, 1] - front) / long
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
                k_, size = (2 * np.pi * 1.1, reach * long * (0.25 + 0.75 * s ** 1.3)) if self.way != 'crawls' else (2 * np.pi * 1.5, reach * long * (0.55 + 0.45 * np.minimum(3 * s, 1)))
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
                s = step((t - a) / (b - a))
                c[name] = tuple((1 - s) * np.array(key[a], float) + s * np.array(key[b], float))
            free = c.pop('free', (0,))[0]
            c['jaw'] = c.pop('jaw', (0,))[0]
            arm = c.pop('arms', (0, 0))
            c['limbs'] = [arm if self.hangs(l) else (arm[0] * 0.6 + arm[1] * 0.4, 0) for l in self.limbs]
            c['feet'] = [((0, 0, 0), 0, free)] * len(self.legs)
            if self.way == 'crawls':
                # its front rises, the rest stays on the ground
                c['turn'] = np.array(c['turn']) * [0.25, 1, 1] if abs(c['turn'][2]) < 10 else c['turn']
            out.append(self.calm(**c))
        return out

    def beat(self, frames, times, size, lean, mean=12):
        """Wing beats: down fast and wide, up slower with the tips trailing, and the body rises as they go down."""
        out = []
        for t in range(frames + 1):
            p = 2 * np.pi * times * t / frames
            q = p + 0.35 * np.sin(p)
            out.append(self.calm(move=(0, 0, -0.10 * size / 45 * np.cos(q - 0.5)), turn=(lean + 2 * np.sin(q), 0, 0), neck=(-0.7 * lean - 1.5 * np.sin(q), 0), wag=4, time=t / frames,
                wings=(mean + size * np.cos(q), 0.55 * size * np.sin(q)), limbs=[(2 * np.sin(q), -0.6 * lean)] * len(self.limbs), feet=[((0, 0, 0), 0, 1)] * len(self.legs)))
        return out

    def flight(self):
        air = {'Fly': (self.beat(18, 1, 42, 10), True, 1.6 * 2 * self.half), 'Dash': (self.beat(12, 1, 46, 18), True, 3.2 * 2 * self.half)}
        if not self.legs:
            return {'Idle': (self.beat(48, 2, 32, 0), True, 0)} | air
        z, high = (0, 0, 0), (0, 0, 0.55)
        return air | {
            'Hover': (self.beat(48, 2, 32, 0), True, 0),
            'TakeOff': (self.keyed(24, move={0: z, 6: (0, 0, -0.12), 14: (0, -0.1, 0.35), 24: high}, turn={0: z, 6: (6, 0, 0), 14: (-8, 0, 0), 24: z},
                wings={0: (self.raised, 0), 6: (52, 15), 14: (-26, -15), 24: (44, 0)}, free={0: (0,), 7: (0,), 12: (1,), 24: (1,)}), False, 0),
            'Land': (self.keyed(24, move={0: high, 12: (0, 0, 0.22), 18: (0, 0, -0.08), 24: z}, turn={0: z, 10: (-12, 0, 0), 18: (4, 0, 0), 24: z},
                wings={0: (44, 0), 6: (-20, -10), 14: (48, 15), 24: (self.raised, 0)}, free={0: (1,), 11: (1,), 17: (0,), 24: (0,)}), False, 0),
        }

    def clips(self):
        """name -> (poses, whether it loops, meters per second)"""
        o = (0, 0)
        z = (0, 0, 0)
        # where the wings are when a beat begins, or at rest on the ground
        rest = (self.raised, 0) if self.legs else (44, 0)
        breath = 2 * np.pi * np.arange(73) / 72
        out = {'Idle': ([self.calm(move=(0, 0, -0.012 * (1 - np.cos(b))), spine=(0.6 * np.sin(b), 0), neck=(1.5 * np.sin(b), 5 * np.sin(b)), head=(0, 4 * np.sin(b)), wag=5, time=b / 2 / np.pi, jaw=1.5 * (1 - np.cos(b)),
            limbs=[(2.5 * np.sin(b), 2 * np.sin(b))] * len(self.limbs)) for b in breath], True, 0)}
        if self.legs:
            two = len(self.legs) == 2
            poses, speed = self.gait(26, 1.0, 0.64, 0.16, 0.05, 0.012)
            out['Walk'] = poses, True, speed
            poses, speed = self.gait(15, 1.7, 0.42, 0.26, 0.10, 0.035, 6 if two else 2)
            out['Run'] = poses, True, speed
        else:
            for name, frames, reach, far in () if self.way == 'flies' else ((('Swim', 40, 0.07, 0.6), ('Dash', 20, 0.1, 0.9)) if self.way == 'swims' else (('Crawl', 40, 0.06, 0.4), ('Dash', 22, 0.08, 0.5))):
                if self.a.size[0] > 0.75 * self.a.size[1] and self.way == 'swims':
                    reach *= 5
                out[name] = self.wave(frames, reach), True, far * self.a.size[1] * FPS / frames
        if self.way == 'flies':
            out |= self.flight()
        reach_ = 0.3 if self.legs else 0.2
        out['Attack'] = self.keyed(30, move={0: z, 9: (0, 0.6 * reach_, -0.10), 13: (0, -reach_, -0.06), 17: (0, -0.8 * reach_, -0.05), 30: z}, turn={0: z, 9: (-7, 0, 0), 13: (9, 0, 0), 17: (6, 0, 0), 30: z},
            wings={0: rest, 9: (50, 10), 14: (-28, -14), 30: rest}, neck={0: o, 9: (-22, 0), 13: (18, 0), 17: (12, 0), 30: o}, head={0: o, 9: (-14, 0), 13: (6, 0), 15: (8, 8), 18: (6, -8), 30: o}, tail={0: o, 9: (14, 0), 13: (-10, 0), 30: o}, jaw={0: (0,), 8: (12,), 12: (36,), 15: (1,), 30: (0,)}, arms={0: o, 9: (18, -35), 13: (4, 75), 17: (2, 55), 30: o}), False, 0
        out['Threat'] = self.keyed(56, move={0: z, 10: (0, 0.12 * reach_, -0.12), 18: (0, 0, 0.02), 42: (0, 0, 0.01), 56: z}, turn={0: z, 10: (4, 0, 0), 18: (-7, 0, 0), 24: (-6, 5, 2), 31: (-6, -5, -2), 38: (-6, 4, 1), 56: z},
            wings={0: rest, 10: (-5, -10), 18: (48, 8), 26: (36, -8), 34: (48, 8), 42: (40, 0), 56: rest}, neck={0: o, 10: (14, 0), 18: (-18, 0), 42: (-14, 0), 56: o}, head={0: o, 10: (8, 0), 18: (-10, 0), 24: (-8, 10), 31: (-8, -10), 38: (-8, 8), 56: o}, tail={0: o, 18: (16, 0), 42: (12, 0), 56: o}, jaw={0: (0,), 10: (2,), 18: (32,), 26: (24,), 34: (32,), 42: (26,), 56: (0,)}, arms={0: o, 10: (4, -10), 18: (38, 30), 42: (34, 26), 56: o}), False, 0
        out['Hit'] = self.keyed(18, move={0: z, 3: (0.05, 0.14, -0.10), 18: z}, turn={0: z, 3: (-6, -9, 6), 9: (2, 3, -2), 18: z}, spine={0: o, 3: (-4, -8), 18: o}, wings={0: rest, 3: (45, 20), 9: (-10, -10), 18: rest}, neck={0: o, 3: (-16, 18), 9: (5, -5), 18: o}, tail={0: o, 4: (10, -30), 11: (0, 10), 18: o}, jaw={0: (0,), 3: (20,), 10: (4,), 18: (0,)}, arms={0: o, 3: (14, 20), 18: o}), False, 0
        # a tall body falls on its side, a flat one rolls on its back
        roll = {0: z, 5: (-6, -5, -6), 14: (4, 0, 50), 25: (0, 4, 182), 29: (0, 4, 174), 33: (0, 4, 178), 48: (0, 4, 178)} if self.flat else {0: z, 5: (-6, -5, -6), 14: (4, 0, 30), 23: (0, 4, 88), 27: (0, 4, 84), 31: (0, 4, 87), 48: (0, 4, 87)}
        fall = dict(turn=roll, move={0: z, 5: (0, 0.08, 0.02), 14: (0.05, 0.05, -0.35), 48: (0.05, 0.05, -0.35)}, neck={0: o, 5: (-20, 14), 20: (10, 0), 26: (4, 0), 48: (6, 0)},
            head={0: o, 5: (-10, 0), 20: (10, 0), 48: (8, 0)}, tail={0: o, 6: (14, 30), 24: (-6, -14), 48: (-6, -10)}, jaw={0: (0,), 5: (26,), 20: (8,), 28: (14,), 48: (12,)}, arms={0: o, 5: (20, 30), 22: (6, 14), 48: (6, 10)}, free={0: (0,), 5: (0,), 12: (1,), 48: (1,)})
        if self.way == 'flies':
            # its wings give up first, and it comes down on its belly between them
            down = 78 if self.upright else 0
            fall |= dict(turn={0: z, 5: (-8, -5, -6), 16: (14 + 0.5 * down, 4, 10), 26: (down, 4, 4), 48: (down, 4, 4)}, wings={0: rest, 6: (52, 20), 18: (30, 30), 27: (0, -4), 48: (0, 0)})
        out['Death'] = self.keyed(48, **fall), False, 0
        return out

    def deliver(self):
        """name -> (transforms per frame, skin per frame, speed, the most a foot misses its place in meters, loops)"""
        made = {}
        for name, (poses, loops, speed) in self.clips().items():
            A, miss, self.miss = [], 0, 0
            for c in poses:
                A.append(self.pose(c) if isinstance(c, dict) else c)
                miss = max(miss, self.miss)
            A, limp = np.array(A), np.zeros(len(A))
            core = self.skin(A, self.core)[..., 2].min(1)
            up = np.maximum(-core, 0) * (self.way != 'swims')
            loose = self.loose
            if name == 'Death':
                # the body comes to lie on the ground, and then the rest follows
                fallen = step((np.arange(len(A)) - 8) / 12)
                up, limp = up * (1 - fallen) - core * fallen, step((np.arange(len(A)) - 12) / 14)
                loose = self.loose | {k: (0.4, 0.45) for l in self.legs for k in l['joints']}
            A[:, :, 2, 3] += up[:, None]
            A = self.swing(A, loops, limp, loose)
            P = self.skin(A)
            if name == 'Death' and self.way != 'swims':
                # it rolls over its legs, not through the ground
                over = np.convolve(np.pad(np.maximum(-P[..., 2].min(1), 0), 2, 'edge'), [0.1, 0.2, 0.4, 0.2, 0.1], 'valid') * (1 - step((np.arange(len(A)) - 26) / 12))
                A[:, :, 2, 3] += over[:, None]
                P[..., 2] += over[:, None]
            made[name] = A, P, speed, miss, loops
        return made
