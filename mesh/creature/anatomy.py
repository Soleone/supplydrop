"""What the parts of a creature do, told from its skeleton alone: which chains of joints stand on the ground, which one ends in the
head, which one trails behind. No animal has a name here, so one with three legs or none works like any other. It faces -Y."""
import numpy as np
from collections import namedtuple
from weights import unit

# joints: from where the part leaves the body to its tip. kind: leg, head, tail, limb (an arm, a wing or a fin) or bit (an ear, a horn).
# side: 1 left, -1 right, 0 middle
Part = namedtuple('Part', 'kind joints side')

def pairs(a):
    """For each leg the one across from it, or None."""
    foot = [a.at[leg.joints[-1], 1] for leg in a.legs]
    row = {side: sorted((i for i, leg in enumerate(a.legs) if leg.side == side), key=lambda i: foot[i]) for side in (-1, 1)}
    out = [None] * len(a.legs)
    if len(row[-1]) == len(row[1]):
        for i, j in zip(row[-1], row[1]):
            out[i], out[j] = j, i
        return out
    nearest = lambda i: min(row[-a.legs[i].side], key=lambda j: abs(foot[i] - foot[j]))
    if row[-1] and row[1]:
        for i in row[1]:
            if nearest(nearest(i)) == i:
                out[i], out[nearest(i)] = nearest(i), i
    return out

class Anatomy:

    def __init__(self, v, joints, parents, w, feet, sockets, skull=None, hard=()):
        """v: the skin, with its soles at z = 0. w: how much each joint carries each point of it. skull: the joint of its head, where that is known.
        hard: the joints that carry parts which can't bend."""
        self.v, self.at, self.par, self.w = v, joints, list(parents), w
        n = len(joints)
        self.kids = [[k for k in range(n) if self.par[k] == i] for i in range(n)]
        self.feet, self.sockets, self.hard = list(feet), dict(sockets), set(hard)
        self.root = self.par.index(-1)
        self.size = np.ptp(v, 0)
        self.tall = self.size[2]
        self.parts = []
        self.measure()
        self.sort(skull)

    def measure(self):
        """Finds the skin that each joint and all behind it carry."""
        main = self.w.argmax(1)
        self.under = [np.isin(main, self.below(i)) for i in range(len(self.par))]

    def below(self, i):
        return [i] + [k for kid in self.kids[i] for k in self.below(kid)]

    def chain(self, tip, stop):
        """The joints from the first one off the body, which is stop, to the tip."""
        out = [tip]
        while self.par[out[-1]] not in stop:
            out.append(self.par[out[-1]])
        out = out[::-1]
        # what lies inside the body before it doesn't bend
        first = self.sockets.get(tip)
        return out[out.index(first):] if first in out else out

    def side(self, i):
        x = self.at[i, 0]
        return 0 if abs(x) < 0.03 * self.size.max() else int(np.sign(x))

    def path(self, i):
        out = [i]
        while self.par[out[-1]] >= 0:
            out.append(self.par[out[-1]])
        return out[::-1]

    def sort(self, known):
        tips = [i for i, kids in enumerate(self.kids) if not kids]
        big = self.size.max()
        def stands(i):
            """How far up a tip's leg goes before it meets the rest of the body, or None if it doesn't stand."""
            path = self.path(i)
            rise = max(self.at[k, 2] for k in path) - self.at[i, 2]
            return rise if rise > (min(0.05 * big, 0.35 * self.tall) if self.side(i) else 0.1 * big) else None
        feet = [i for i in self.feet if stands(i) is not None]
        def leg_of(i):
            """The highest joint that carries this foot and nothing else of note."""
            top = i
            for k in self.path(i)[::-1]:
                tips_ = [t for t in tips if t in self.below(k) and t != i]
                if k == self.root or any(t in feet for t in tips_):
                    break
                if all(self.near_leg(t, k, i) for t in tips_):
                    top = k
            return top
        # a tail that touches the ground lies in the middle and goes back more than down
        legs = {}
        for i in feet:
            top = leg_of(i)
            far = self.at[i] - self.at[top]
            if not (self.side(i) == 0 and self.side(top) == 0 and abs(far[1]) > 1.2 * abs(far[2])):
                legs[top] = i
        # a foot in the middle of a step hangs in the air, across from one that stands alone
        across = lambda i, j: np.linalg.norm((self.at[i] * [-1, 1, 1] - self.at[j])[[0, 0, 1]] * [1, 0, 1])
        for i in [i for i in legs.values() if self.side(i) and not any(across(i, j) < 0.2 * big for j in legs.values())]:
            on = {k for top in legs for k in self.below(top)}
            other = [j for j in tips if j not in on and self.side(j) == -self.side(i) and self.at[j, 2] < 0.25 * self.tall and across(i, j) < 0.25 * big]
            if other:
                foot = min(other, key=lambda j: across(i, j))
                feet.append(foot)
                legs[leg_of(foot)] = foot
        far = {top: np.linalg.norm(self.at[i] - self.at[self.chain(i, {self.par[top]})[0]]) for top, i in legs.items()}
        # when the belly lies on the ground, some of what sticks out beside it is a toe or a fold of skin
        trunk = [k for k in range(len(self.par)) if sum(top in self.below(k) for top in legs) > 1]
        lies = self.v[np.isin(self.w.argmax(1), trunk), 2].min(initial=1) < 0.02 * big
        legs = {top: i for top, i in legs.items() if not lies or far[top] > 0.55 * max(far.values())}
        self.legs = []
        for top, tip in legs.items():
            self.legs.append(Part('leg', self.chain(tip, {self.par[top]}), self.side(tip)))
        self.add_thighs()
        taken = {k for leg in self.legs for k in self.below(leg.joints[0])}
        free = [i for i in tips if i not in taken]
        # the head is the thick end that is furthest to the front, or on something upright the highest. Of two horns or eye stalks that
        # mirror each other it is where they part.
        twin = {i: next((j for j in free if j != i and np.linalg.norm(self.at[j] * [-1, 1, 1] - self.at[i]) < 0.1 * big), None) for i in free if self.side(i)}
        ends = [i for i in free if twin.get(i) is None] + [[k for k in self.path(i) if j in self.below(k)][-1] for i, j in twin.items() if j is not None]
        # a long neck may be bent a little to one side
        near = lambda i: abs(self.at[i, 0]) < 0.06 * big
        middle = [i for i in ends if near(i) or near(self.par[i])] or ends
        base = np.mean([self.at[leg.joints[0]] for leg in self.legs], 0) if self.legs else self.at.mean(0)
        ends_ahead = len(self.legs) <= 6 or any(self.at[i, 1] < base[1] for i in middle)
        if not ends_ahead:
            # of one that sets even its feelers on the ground only the two ends of its tail are left, so its body itself ends in the head
            middle = [min({k for leg in self.legs for k in self.path(leg.joints[0])[:-1]}, key=lambda k: self.at[k, 1])]
        def ahead(i):
            mass = self.under[self.par[i] if self.par[i] >= 0 and not self.kids[i] else i].mean()
            return (base[1] - self.at[i, 1]) + 0.8 * (self.at[i, 2] - base[2]) + 0.4 * big * min(mass, 0.25)
        self.head = self.tail = None
        body = set(self.path(self.root))
        for leg in self.legs:
            body |= set(self.path(leg.joints[0])[:-1])
        if middle or known is not None:
            head = max(middle, key=ahead) if known is None else known
            self.head = head
            spine = self.path(head)
            # the tail goes furthest back, and hardly to the side
            behind = lambda i: self.at[i, 1] - 1.5 * abs(self.at[i, 0])
            back = [i for i in free if i not in spine]
            if back:
                tail = max(back, key=behind)
                # the body of a worm may lie in a curve, and then ends beside it
                far = lambda i: np.linalg.norm(np.diff(self.at[[k for k in self.path(i) if k not in spine[1:]]], axis=0), axis=1).sum()
                curved = [i for i in back if not self.legs and twin.get(i) is None and self.at[i, 1] > base[1] + 0.08 * big and far(i) > 0.5 * big]
                if curved:
                    self.tail = max(curved, key=far)
                elif behind(tail) > (max(self.at[leg.joints[0], 1] for leg in self.legs) if self.legs else base[1]) + 0.08 * big:
                    self.tail = tail
        self.trunk = sorted(body)
        if self.head is not None:
            # arms and wings hang from the chest, so the neck begins above them; horns grow where the head is nearly over
            line = self.path(self.head)
            on = lambda k, i: np.linalg.norm(self.at[i] - self.at[k])
            def far(k, i):
                """How far what ends in i reaches from k. Folded arms end near the chest, and with the head known nothing else here is like them."""
                skin = self.under[self.chain(i, line)[0]]
                return on(k, i) if known is None or not skin.any() else np.quantile(np.linalg.norm(self.v[skin] - self.at[k], axis=1), 0.98)
            sides = {}
            for k, after in zip(line, line[1:]):
                sides |= {self.side(i): k for i in free if i in self.below(k) and i not in self.below(after) and self.side(i) and far(k, i) > 0.2 * big}
                # one arm may leave the chest a little before the other
                if len(sides) == 2 and k in sides.values() and on(sides[-1], sides[1]) < 0.1 * big and on(k, self.head) > 0.14 * big:
                    body |= set(self.path(k))
            # what grows out of the skull are ears, horns or a jaw, so the skull is where they part
            up = [k for k in self.path(self.head) if k not in body]
            skull = next((k for k in up if len(self.kids[k]) > 1 and self.under[k].mean() < 0.4), up[-1] if up else self.head)
            if self.kids[skull] == [] and len(up) > 1:
                skull = up[-2] if np.linalg.norm(self.at[up[-1]] - self.at[up[-2]]) < 0.15 * big else up[-1]
            skull = skull if known is None else known
            self.skull = skull
            self.parts.append(Part('head', up[:up.index(skull) + 1] if skull in up else [skull], 0))
            taken |= set(self.parts[-1].joints) | (set(self.below(skull)) if ends_ahead else set())
        if self.tail is not None:
            tail = self.chain(self.tail, body | taken | {self.root})
            self.parts.append(Part('tail', tail, 0))
            taken |= set(self.below(tail[0]))
            body |= set(self.path(tail[0])[:-1])
        stop = body | taken | {self.root}
        rest = []
        # the longest first, so that a finger hangs from its arm and not the other way round
        for i in sorted(free, key=lambda i: -np.linalg.norm(self.at[i] - self.at[self.chain(i, stop)[0]])):
            if i in taken:
                continue
            joints = self.chain(i, stop)
            long = np.linalg.norm(np.diff(self.at[[max(self.par[joints[0]], 0), *joints]], axis=0), axis=1).sum()
            rest.append((joints, long, self.par[joints[0]] in body))
            within = set(self.path(joints[0])[:-1]) - taken
            body |= within
            taken |= set(joints)
            stop |= set(joints) | within
        # arms, wings and fins come in pairs
        for joints, long, off_body in rest:
            tip = self.at[joints[-1]] * [-1, 1, 1]
            pair = off_body and long > 0.12 * big and self.side(joints[-1]) and any(other and np.linalg.norm(self.at[j[-1]] - tip) < 0.15 * big for j, _, other in rest if j is not joints)
            self.parts.append(Part('limb' if pair else 'bit', joints, self.side(joints[-1])))

    def add_thighs(self):
        """A leg gets thicker than its lower half long before it ends in the hip. What goes on straight up above it, and carries no other
        leg, is its thigh, except on a squat body that swallows it."""
        def thigh(leg):
            out, foot = [], self.at[leg.joints[0], 0]
            for k in self.path(leg.joints[0])[-2:0:-1]:
                last = self.at[out[-1] if out else leg.joints[0]]
                if any(other.joints[-1] in self.below(k) for other in self.legs if other is not leg) or self.at[k, 0] * np.sign(foot) < 0.66 * abs(foot) or self.at[k, 2] - last[2] < 0.6 * np.linalg.norm(self.at[k] - last):
                    break
                out.append(k)
            top, knee = self.at[out[-1] if out else leg.joints[0], 2], self.at[leg.joints[0], 2]
            return out if top > max(0.33 * self.size.max(), 1.25 * knee) else []
        thighs = [thigh(leg) for leg in self.legs]
        # both of a pair or none
        twins = [min((j for j, other in enumerate(self.legs) if other.side == -leg.side), key=lambda j: abs(self.at[self.legs[j].joints[0], 1] - self.at[leg.joints[0], 1]), default=None) for leg in self.legs]
        for i, (leg, twin) in enumerate(zip(list(self.legs), twins)):
            both = 0 if twin is None or not leg.side else min(len(thighs[i]), len(thighs[twin]))
            self.legs[i] = leg._replace(joints=thighs[i][:both][::-1] + leg.joints)

    def many_legs(self):
        """Whether it walks on a row of legs on each side, as a centipede does. The frills of a snail also come in pairs, but its belly
        lies on the ground between them."""
        if sum(j is not None for j in pairs(self)) < 8:
            return False
        hips = np.array([self.at[leg.joints[0]] for leg in self.legs])
        on = np.isin(self.w.argmax(1), [k for leg in self.legs for k in self.below(leg.joints[0])], invert=True)
        places = np.linspace(hips[:, 1].min(), hips[:, 1].max(), 9)[1:-1]
        under = [self.v[on & (abs(self.v[:, 1] - y) < 0.02 * self.size.max()), 2].min(initial=self.tall) for y in places]
        return np.median(under) > 0.15 * self.tall

    def girth(self, leg):
        """How thick the skin is around the bones of a leg."""
        out = []
        for k, end in zip(leg.joints, leg.joints[1:]):
            on = self.w[:, k] > 0.5
            if on.any():
                off, way = self.v[on] - self.at[k], unit(self.at[end] - self.at[k])
                out.append(np.median(np.linalg.norm(off - np.outer(off @ way, way), axis=1)))
        return np.median(out) if out else 0

    def find_arms(self):
        """The first pair of many legs is feelers, and that of a few is claws if it is thicker than the others or alone has hard parts, when both reach further
        ahead than all that isn't leg, and clearly more to the front than the pair behind them. Returns whether there is one."""
        rows = sorted(((i, j) for i, j in enumerate(pairs(self)) if j is not None and i < j), key=lambda ij: sum(self.at[self.legs[i].joints[0], 1] for i in ij))
        thick = lambda row: np.mean([self.girth(self.legs[i]) for i in row])
        armed = [any(self.hard & set(self.legs[i].joints) for i in row) for row in rows]
        if len(rows) < 3 or len(rows) < 5 and not (armed[0] and not any(armed[1:])) and thick(rows[0]) < 1.25 * max(map(thick, rows[1:])):
            return False
        body = np.isin(self.w.argmax(1), [k for leg in self.legs for k in self.below(leg.joints[0])], invert=True)
        def ahead(i):
            way = self.at[self.legs[i].joints[-1]] - self.at[self.legs[i].joints[0]]
            return np.degrees(np.arctan2(-way[1], abs(way[0])))
        first, second = rows[0], rows[1]
        if all(self.at[self.legs[i].joints[-1], 1] < self.v[body, 1].min() for i in first) and min(ahead(i) for i in first) > max(ahead(i) for i in second) + 15:
            self.parts += [Part('limb', self.legs[i].joints, self.legs[i].side) for i in first]
            self.legs = [leg for i, leg in enumerate(self.legs) if i not in first]
            return True
        return False

    def release_legs(self):
        """What doesn't walk has fins where another has legs."""
        self.parts += [Part('limb' if leg.side else 'bit', leg.joints, leg.side) for leg in self.legs]
        self.legs = []

    def near_leg(self, tip, top, foot):
        """Whether a short end belongs to a leg, such as a heel, instead of to the body the leg hangs from."""
        joint = [k for k in self.path(tip) if foot in self.below(k)][-1]
        return self.at[tip, 2] < (self.at[top, 2] + self.at[foot, 2]) / 2 and np.linalg.norm(self.at[tip] - self.at[joint]) < 0.6 * np.linalg.norm(self.at[top] - self.at[foot])

    def __str__(self):
        n = lambda kind: sum(p.kind == kind for p in self.parts)
        return f'{len(self.legs)} legs {[(p.side, len(p.joints)) for p in self.legs]}, head {n("head")}, tail {n("tail")}, {n("limb")} limbs, {n("bit")} bits'
