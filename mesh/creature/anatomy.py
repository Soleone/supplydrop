"""What the parts of a creature do, told from its skeleton alone: which chains of joints stand on the ground, which one ends in the
head, which one trails behind. No animal has a name here, so one with three legs or none works like any other. It faces -Y."""
import numpy as np
from collections import namedtuple

# joints: from where the part leaves the body to its tip. kind: leg, head, tail, limb (an arm, a wing or a fin) or bit (an ear, a horn).
# side: 1 left, -1 right, 0 middle
Part = namedtuple('Part', 'kind joints side')

class Anatomy:

    def __init__(self, v, joints, parents, w, feet, sockets):
        """v: the skin, with its soles at z = 0. w: how much each joint carries each point of it."""
        self.v, self.at, self.par, self.w = v, joints, list(parents), w
        n = len(joints)
        self.kids = [[k for k in range(n) if self.par[k] == i] for i in range(n)]
        self.feet, self.sockets = list(feet), dict(sockets)
        self.root = self.par.index(-1)
        self.size = np.ptp(v, 0)
        self.tall = self.size[2]
        main = w.argmax(1)
        # the skin that each joint and all behind it carry
        self.under = [np.isin(main, self.below(i)) for i in range(n)]
        self.parts = []
        self.sort()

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

    def sort(self):
        tips = [i for i, kids in enumerate(self.kids) if not kids]
        big = self.size.max()
        def stands(i):
            """How far up a tip's leg goes before it meets the rest of the body, or None if it doesn't stand."""
            path = self.path(i)
            rise = max(self.at[k, 2] for k in path) - self.at[i, 2]
            return rise if rise > (0.05 if self.side(i) else 0.1) * big else None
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
        taken = {k for leg in self.legs for k in self.below(leg.joints[0])}
        free = [i for i in tips if i not in taken]
        # the head is the thick end that is furthest to the front, or on something upright the highest. Of two horns or eye stalks that
        # mirror each other it is where they part.
        twin = {i: next((j for j in free if j != i and np.linalg.norm(self.at[j] * [-1, 1, 1] - self.at[i]) < 0.1 * big), None) for i in free if self.side(i)}
        ends = [i for i in free if twin.get(i) is None] + [[k for k in self.path(i) if j in self.below(k)][-1] for i, j in twin.items() if j is not None]
        middle = [i for i in ends if self.side(i) == 0 or self.side(self.par[i]) == 0] or ends
        base = np.mean([self.at[leg.joints[0]] for leg in self.legs], 0) if self.legs else self.at.mean(0)
        def ahead(i):
            mass = self.under[self.par[i] if self.par[i] >= 0 and not self.kids[i] else i].mean()
            return (base[1] - self.at[i, 1]) + 0.8 * (self.at[i, 2] - base[2]) + 0.4 * big * min(mass, 0.25)
        self.head = self.tail = None
        body = set(self.path(self.root))
        for leg in self.legs:
            body |= set(self.path(leg.joints[0])[:-1])
        if middle:
            head = max(middle, key=ahead)
            self.head = head
            spine = self.path(head)
            # the tail goes furthest back, and hardly to the side
            behind = lambda i: self.at[i, 1] - 1.5 * abs(self.at[i, 0])
            back = [i for i in free if i not in spine]
            if back:
                tail = max(back, key=behind)
                if behind(tail) > (max(self.at[leg.joints[0], 1] for leg in self.legs) if self.legs else base[1]) + 0.08 * big:
                    self.tail = tail
        self.trunk = sorted(body)
        if self.head is not None:
            # arms and wings hang from the chest, so the neck begins above them; horns grow where the head is nearly over
            line = self.path(self.head)
            on = lambda k, i: np.linalg.norm(self.at[i] - self.at[k])
            for k, after in zip(line, line[1:]):
                off = [i for i in free if i in self.below(k) and i not in self.below(after) and self.side(i) and on(k, i) > 0.2 * big]
                if {self.side(i) for i in off} == {-1, 1} and on(k, self.head) > 0.14 * big:
                    body |= set(self.path(k))
            # what grows out of the skull are ears, horns or a jaw, so the skull is where they part
            up = [k for k in self.path(self.head) if k not in body]
            skull = next((k for k in up if len(self.kids[k]) > 1 and self.under[k].mean() < 0.4), up[-1] if up else self.head)
            if self.kids[skull] == [] and len(up) > 1:
                skull = up[-2] if np.linalg.norm(self.at[up[-1]] - self.at[up[-2]]) < 0.15 * big else up[-1]
            self.skull = skull
            self.parts.append(Part('head', up[:up.index(skull) + 1] if skull in up else [skull], 0))
            taken |= set(self.parts[-1].joints) | set(self.below(skull))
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
