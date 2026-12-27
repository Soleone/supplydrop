"""A wing with an arm inside and feathers or skin behind it, that beats, bends and folds. For birds, bats, dragons and pterosaurs.
Seen from above it is flat: a is how far a point is out from the shoulder towards the tip of the wing, b how far back, in wing
lengths. plumage.py gives it feathers or skin."""
import numpy as np
from mathutils.kdtree import KDTree
from reptile import unit
from weights import step
# shoulder, elbow and wrist, and for feathers the end of the hand
ARM = {'feathers': np.array([(0, 0), (0.21, 0.085), (0.45, -0.035), (0.64, 0.0)]), 'skin': np.array([(0, 0), (0.25, 0.12), (0.47, -0.06)]), 'membrane': np.array([(0, 0), (0.20, 0.07), (0.51, -0.05)])}
# where the fingers of a wing of skin end, from the front one, and the end of the ray at its elbow. A membrane hangs from the front one alone: the others only spread it.
TIPS = {'skin': np.array([(1.0, 0.07), (0.93, 0.33), (0.75, 0.47), (0.53, 0.50), (0.27, 0.47)]), 'membrane': np.array([(1.0, 0.05), (0.87, 0.16), (0.71, 0.23), (0.53, 0.28), (0.27, 0.34)])}
FINGERS = {'skin': 4, 'membrane': 1}
# how a membrane is folded when its wrist stands on the ground, from straight down (0) to straight back (90) and up. The arm bends as far as it has to.
STOOD = {**{f'Finger{k + 1}{end}': 142 - 8 * k for k in range(4) for end in ('', 'Tip')}, **{f'Web{k + 1}': 138 - 8 * k for k in range(4)}, 'Fan': 108}
PRIMARIES, SECONDARIES = 5, 4
# where the shoulder blade turns, inside the body, and how much of the way of the arm it goes along
INNER, ALONG = np.array([-0.07, 0.02]), 0.4
# the same for the feathers beside the body
BESIDE = 0.55

def bones(kind):
    """Each bone: name, the one that holds it (-1 is the body), where it starts, which way it points open and folded, in degrees
    from straight out (0) to straight back (90), how much it hangs behind the beat, and how much its end bends on top of that."""
    joints = ARM[kind]
    way = lambda s, e: np.degrees(np.arctan2(e[1] - s[1], e[0] - s[0]))
    out = [('Shoulder', -1, INNER, 0, 0, 0, 0),
        ('UpperArm', 0, joints[0], way(joints[0], joints[1]), 72 if kind == 'feathers' else 62, 0, 0),
        ('ForeArm', 1, joints[1], way(joints[1], joints[2]), -48 if kind == 'feathers' else -58, 0.45, 0)]
    if kind == 'feathers':
        out.append(('Hand', 2, joints[2], way(joints[2], joints[3]), 84, 1, 0))
        for k, t in enumerate(np.linspace(0, 1, PRIMARIES)):
            out.append((f'Primary{k + 1}', 3, joints[3] + t * (joints[2] - joints[3]), 4 + 68 * t, 86 - 4 * t, 1, 0.6 - 0.4 * t))
        for k, t in enumerate(np.linspace(0, 1, SECONDARIES)):
            out.append((f'Secondary{k + 1}', 2, joints[2] + t * (joints[1] - joints[2]), 75 + 15 * t, 83 + 5 * t, 0.35, 0.3))
        return out + [('Tertial', 1, joints[1] * 0.3, 94, 86, 0, 0.2)]
    for k, end in enumerate(TIPS[kind][:-1]):
        middle = (joints[2] + end) / 2
        turned = 84 + 8 * k
        out.append((f'Finger{k + 1}', 2, joints[2], way(joints[2], end), turned, 1, 0))
        out.append((f'Finger{k + 1}Tip', len(out) - 1, middle, way(joints[2], end), turned, 2, 0))
    out.append(('Fan', 1, joints[1], way(joints[1], TIPS[kind][-1]), 112, 0.35, 0))
    # The skin between two fingers follows both, sinks between them when they close and fills with air when they beat.
    for k in range(4):
        one, two = out[3 + 2 * k], out[5 + 2 * k]
        out.append((f'Web{k + 1}', 2, (one[2] + two[2]) / 2, (one[3] + two[3]) / 2, (one[4] + two[4]) / 2, (one[5] + two[5]) / 2, 0.5))
    return out

def turn_about(axis, degrees):
    x, y, z = unit(axis)
    K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    a = np.radians(degrees)
    return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K

def part_of(R, share):
    """That share of a turn."""
    u, _, x = np.linalg.svd((1 - share) * np.eye(3) + share * R)
    return u @ x

def about(o, R):
    M = np.eye(4)
    M[:3, :3] = R
    M[:3, 3] = o - R @ o
    return M

def clear_floor(joints, skin, share):
    """Move a wing and its share of the final skin together, including the shoulder seam."""
    z = skin[:, 2]
    # Rotations can dip between keys even when both endpoints touch.
    gap = 0.0005
    below = (z < gap) & (share > 0)
    # Each point rises by its wing share of the lift. Fade out the influence
    # of tiny weights so a buried body part cannot pull up the whole wing.
    s = share[below]
    lift = np.max((gap - z[below]) * s / np.maximum(s, 0.25)**2, initial=0)
    joints[:, 2, 3] += lift
    z += lift * share

def beat(phase, wing, flap):
    """Where a wing is, that far through a beat: (up, back, front edge up, folded, how far the hand hangs behind), and how high in the beat, from 1 to -1."""
    up, back, twist, fold = wing
    # it comes down faster than it goes up
    a = 2 * np.pi * (phase / 0.9 if phase < 0.45 else 0.5 + (phase - 0.45) / 1.1)
    high, down = np.cos(a), np.sin(a)
    # down and forward wide open, then up and back half closed with a limp hand
    fold = fold + 0.38 * min(flap / 40, 1) * max(-down, 0) * (1 - fold)
    return (up + flap * high, back + 0.25 * flap * high, twist - 0.3 * flap * down, fold, -(0.4 if down > 0 else 0.75) * flap * down), high

class Wing:

    def __init__(self, shoulder, sign, long, kind, lay=np.eye(3)):
        """lay: turns the body until its back is up, when it stands upright. All angles of the wing are measured there."""
        self.shoulder, self.sign, self.long, self.kind, self.lay = (np.array(shoulder, float), sign, long, kind, lay)
        self.frame = lay.T @ np.diag([sign, 1.0, 1.0])
        self.bones = bones(kind)
        # how far the shoulder sinks while the wing stands on its wrist
        self.sag = np.zeros(3)

    def at(self, place):
        return self.shoulder + self.frame[:, :2] @ place * self.long

    def bind(self):
        """Where each bone is at rest, and which of them holds it: -1 is the body."""
        out = []
        for _, _, start, angle, *_ in self.bones:
            m = np.eye(4)
            y = self.frame[:, :2] @ (np.cos(np.radians(angle)), np.sin(np.radians(angle)))
            x = unit(np.cross(y, self.frame[:, 2]))
            m[:3, :3] = np.stack([x, y, np.cross(x, y)], -1)
            m[:3, 3] = self.at(start)
            out.append(m)
        return out, [b[1] for b in self.bones]

    def carry(self, v, w, first, held, own):
        """Writes who holds each point into w, where the bones of this wing start at first. The skin of the body around the shoulder follows the shoulder blade,
        and what the wing leaves to the body goes along with the nearest skin of it. held: the points of the wing and the shares of its bones, the body first."""
        ids, share = held
        off = (v[:own] - self.shoulder) @ self.frame / self.long
        inner = INNER[0] - 0.02
        near = 0.8 * step(1.25 - np.linalg.norm(off, axis=1) / 0.24) * step((off[:, 0] - inner) / 0.08)
        w[:own] *= 1 - near[:, None]
        w[:own, first] += near
        tree = KDTree(own)
        for i, x in enumerate(v[:own]):
            tree.insert(x, i)
        tree.balance()
        beside = [tree.find(x)[1] for x in v[ids]]
        w[ids] = share[:, :1] * w[beside]
        w[ids, first:first + len(self.bones)] += share[:, 1:]

    def grip(self, body, place):
        """How the arm stands with its wrist at that place, for pose(): the frame of the wing in the body and the angles of its bones."""
        aim, turn = place, body[:3, :3]
        joints = ARM[self.kind] * self.long
        upper, fore = (np.linalg.norm(b - a) for a, b in zip(joints, joints[1:]))
        for _ in range(5):
            r = aim - turn @ self.shoulder - body[:3, 3]
            out, behind = unit(r * [1, 0, 1]), np.array([0, 1.0, 0])
            down, far = r @ out, min(np.linalg.norm(r), 0.999 * (upper + fore))
            way = np.degrees(np.arctan2(r[1], down))
            corner = lambda a, b, c: np.degrees(np.arccos(np.clip((a * a + b * b - c * c) / (2 * a * b), -1, 1)))
            # its elbow points back
            stand = turn.T @ np.stack([out, behind, np.cross(out, behind) * self.sign], -1), {**STOOD, 'UpperArm': way + corner(upper, far, fore), 'ForeArm': way - corner(fore, far, upper)}
            wrist = body @ self.pose(0, 0, 0, 1, 0, stand=(1, *stand))[2] @ [*self.at(ARM[self.kind][2]), 1]
            aim = aim + place - wrist[:3]
        return stand, np.linalg.norm(place - wrist[:3])

    def pose(self, up, back, twist, fold, bend, level=np.eye(3), limp=0, stand=None):
        """The turn of each bone while the body stands still. up: how far the wing points up; back: how far it is swept;
        twist: how far its front edge is up; fold: 0 is open, 1 folded; bend: how far the hand hangs behind the beat;
        level: turns an open wing; limp: 1 when it lies where it falls, also half folded. A folded wing lies on its side against the body, as deep as the last search allowed.
        stand: how much of it stands on its wrist, and what grip() says about that."""
        s = self.sign
        held = fold * (1 - limp)
        goal = np.array([up, back, twist]) * (1 - held) + np.array(self.folded) * held
        u, k, t = np.radians(goal)
        out = np.array([s * np.cos(u) * np.cos(k), np.cos(u) * np.sin(k), np.sin(u)])
        top = np.array([-s * np.sin(u), 0, np.cos(u)])
        behind = unit(np.cross(top, out)) * s
        frame = level @ self.lay.T @ turn_about(out, -s * goal[2]) @ np.stack([out, behind, np.cross(out, behind) * s], -1)
        on, standing, angles = stand or (0, frame, {})
        u, _, x = np.linalg.svd((1 - on) * frame + on * standing)
        frame = u @ x
        A = []
        for name, hold, start, angle, folded, hangs, bends in self.bones:
            folded += on * (angles.get(name, folded) - folded)
            c, z = np.cos(np.radians(fold * (folded - angle))), np.sin(np.radians(fold * (folded - angle)))
            flat = np.array([[c, -z, 0], [z, c, 0], [0, 0, 1]])
            c, z = np.cos(np.radians(-bend * hangs)), np.sin(np.radians(-bend * hangs))
            hang = np.array([[c, 0, -z], [0, 1, 0], [z, 0, c]])
            way = np.radians(angle)
            tip = turn_about((np.sin(way), -np.cos(way), 0), -bend * bends - (14 * fold if name.startswith('Web') else 0))
            R = frame @ hang @ flat @ tip @ self.frame.T
            if name == 'Shoulder':
                # under a standing wing it only slides down, or the skin above it swings off the back
                R = part_of(R, ALONG * (1 - on))
            elif name == 'Tertial':
                R = level @ part_of(level.T @ R, BESIDE + (1 - BESIDE) * fold)
            rest = self.at(start)
            now = rest - [s * fold * self.tuck, 0, 0] + on * self.sag if hold < 0 else A[hold][:3, :3] @ rest + A[hold][:3, 3]
            A.append(np.block([[R, (now - R @ rest)[:, None]], [np.zeros(3), 1]]))
        return A

    def folds(self, v, w, body, normals):
        """How well each way to fold keeps the wing out of the body and close to it: (up, back, twist), how far in, and a cost."""
        ids = np.flatnonzero(w[:, 0] < 0.05)
        ids = ids[::len(ids) // 220 + 1]
        q, w = v[ids], w[ids]
        near = KDTree(len(body))
        for i, x in enumerate(body):
            near.insert(x, i)
        near.balance()
        costs = {}
        # feathers lie along the flanks of an animal, but behind the back of what stands upright
        ups = range(-80, -39, 10) if self.kind == 'feathers' and (self.lay == np.eye(3)).all() else range(40, 71, 10)
        for up in ups:
            for back in range(-10, 21, 6):
                for twist, self.tuck in ((a, b) for a in (-20, -10, 0, 10, 20) for b in (0, 0.02, 0.04)):
                    self.folded = (up, back, twist)
                    A = np.array([np.eye(4), *self.pose(0, 0, 0, 1, 0)])
                    P = np.einsum('vj,jab,vb->va', w, A[:, :3], np.c_[q, np.ones(len(q))])
                    inside, off = 0, 0
                    for x in P:
                        c, i, d = near.find(x)
                        depth = (np.array(c) - x) @ normals[i]
                        inside += max(depth + 0.006, 0) if d < 0.12 else 0
                        off += d
                    over = np.maximum(0.01 - self.sign * P[:, 0], 0).sum()
                    low = np.maximum(0.05 - P[:, 2], 0).sum()
                    costs[self.folded, self.tuck] = 12 * inside + 0.6 * off + 8 * over + 10 * low
        return costs

def fold_alike(wings, costs):
    """Both wings fold the way that suits them best together."""
    best = min(costs[0], key=lambda k: sum(c[k] for c in costs))
    for wing in wings:
        wing.folded, wing.tuck = best
    print('folds', best, [round(float(c[best]), 1) for c in costs])
