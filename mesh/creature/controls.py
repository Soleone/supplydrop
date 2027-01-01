"""What holds a pose of a creature of any shape together: a leg that folds in one plane, as a knee does, and ends that lie on the ground
instead of in it. Everything faces -Y, with its left at +X."""
import numpy as np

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

def spin(axis, angle):
    """Turns about an axis, by one angle in radians or one for each of many."""
    x, y, z = axis
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    angle = np.asarray(angle)[..., None, None]
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * (k @ k)

def frame(way, axis):
    """Three directions: way, axis made square to it, and what is square to both."""
    axis = unit(axis - (axis @ way) * way)
    return np.stack([way, axis, np.cross(way, axis)], 1)

class Leg:
    """Folds and stretches a chain of joints in the plane in which it bends at rest, so that its knee keeps its side. All its bends grow
    and shrink together, which keeps the zigzag of a hock."""

    def __init__(self, line, like=None, fore=False):
        """like: the leg across from it, which shows better how both bend. fore: a front leg of four, which bends back at its elbow and ahead at its wrist."""
        self.line, self.bones = line, np.diff(line, axis=0)
        size = np.linalg.norm(self.bones, axis=1)
        chord = line[-1] - line[0]
        way = unit(chord)
        off = line - line[0]
        off = off - np.outer(off @ way, way)
        bow = off[np.linalg.norm(off, axis=1).argmax()]
        # a leg that is nearly straight doesn't show how it bends: to the back when it stands below the body, up when it sprawls
        weak = size.sum() < 1.03 * np.linalg.norm(chord)
        if weak:
            bow = np.array([0, 1.0, 0]) if abs(way[2]) > 0.8 else np.array([0, 0, 1.0])
        self.bow = np.linalg.norm(bow) / np.linalg.norm(chord) if not weak else 0
        self.axis = frame(way, np.cross(way, bow) if like is None else like.axis * [1, -1, -1])[:, 1]
        side = np.cross(self.axis, way)
        slope = np.unwrap(np.arctan2(self.bones @ side, self.bones @ way))
        self.bends = np.diff(slope)
        if like is not None:
            self.fold = like.fold
            self.measure()
            return
        most = abs(self.bends).max(initial=0)
        # how much each joint takes part in folding: as it is bent already, or the one in the middle
        if weak and fore and len(self.bends) == 2:
            self.fold = np.array([-0.8, 1])
        elif weak or most < np.radians(8):
            self.fold = np.zeros(len(self.bends))
            if len(self.fold):
                knee = abs(np.cumsum(size)[:-1] - size.sum() / 2).argmin()
                # one that clearly bends the other way already goes on that way
                self.fold[knee] = 1 if self.bends[knee] > np.radians(4) else -1
        else:
            self.fold = self.bends / most
        self.measure()
        if len(self.fold) > 1 and (self.spans[-1] > 0.4 * self.long or abs(self.fold).min() < 0.2):
            # folding at its hock alone would keep it long and its thigh stiff, so the knee before it folds the other way
            most = abs(self.fold).argmax()
            other = -np.sign(self.fold[most]) * self.fold
            other[most] = -np.inf
            knee = other.argmax() if other.max() > 0.04 else most - 1 if most else 1
            self.fold[knee] = -np.sign(self.fold[most]) * max(other[knee], 0.7)
            self.measure()

    def measure(self):
        """How far its end is from its hip, from as straight as it gets, at -1, over its rest at 0 to as folded as a knee goes."""
        self.steps = np.r_[np.linspace(-1, 0, 9)[:-1], np.linspace(0, 2.7, 46)]
        self.spans = np.linalg.norm(self.ends(self.steps), axis=1)
        # once it curls up past its shortest it would only get longer again
        last = 8 + self.spans[8:].argmin() + 1
        self.steps, self.spans = self.steps[:last], np.minimum.accumulate(self.spans[:last])
        self.long = self.spans[0]

    def turns(self, s):
        """How far each bone turns in the plane, for each s."""
        s = np.asarray(s, float)[..., None]
        bends = np.where(s < 0, s * self.bends, np.clip(self.bends + s * self.fold, -2.7, 2.7) - self.bends)
        return np.concatenate([np.zeros(bends.shape[:-1] + (1,)), np.cumsum(bends, -1)], -1)

    def ends(self, s):
        return np.einsum('...iab,ib->...a', spin(self.axis, self.turns(s)), self.bones)

    def solve(self, hip, goal, held):
        """Its joints and the turn of each bone, with its end at goal or as near as it gets. held: how the body it hangs from is turned."""
        want = goal - hip
        far = np.linalg.norm(want)
        low, high = 0.0, 1.0
        i = int(np.clip(np.searchsorted(-self.spans, -far), 1, len(self.spans) - 1))
        if far >= self.spans[0]:
            s = self.steps[0]
        elif far <= self.spans[-1]:
            s = self.steps[-1]
        else:
            a, b = self.steps[i - 1], self.steps[i]
            for _ in range(24):
                s = (a + b) / 2
                a, b = (s, b) if np.linalg.norm(self.ends(s)) > far else (a, s)
        R = spin(self.axis, self.turns(s))
        end = np.einsum('iab,ib->a', R, self.bones)
        way = unit(want) if far > 1e-6 else held @ unit(end)
        R = frame(way, held @ self.axis) @ frame(unit(end), self.axis).T @ R
        return hip + np.r_[np.zeros((1, 3)), np.cumsum(np.einsum('iab,ib->ia', R, self.bones), 0)], R

def to_ground(A, chains, below, path, joints, v, w, rounds=16):
    """Turns the joints of each chain up until none of its skin lies in the ground, or down until some does.
    A: one pose, changed in place. chains: (its joints, how far in radians it may fall)."""
    main = w.argmax(1)
    for chain, fall in chains:
        under = below(chain[0])
        on = np.flatnonzero(w[:, under].sum(1) > 0.5)
        if not len(on):
            continue
        skin, share = np.c_[v[on], np.ones(len(on))], w[on]
        for _ in range(rounds):
            z = np.einsum('vb,vb->v', share @ A[:, 2], skin)
            i = z.argmin()
            up = -z[i]
            if abs(up) < 0.001 or up < 0 and fall < 0.01:
                break
            point = np.einsum('ab,b->a', np.einsum('j,jab->ab', share[i], A[:, :3]), skin[i])
            # one that falls does so from where it hangs, one that lies in the ground bends all the way
            turning = [k for k in path(main[on[i]]) if k in under][:None if up > 0 else max(len(chain) // 2, 1)]
            arm = point - np.array([A[k, :3, :3] @ joints[k] + A[k, :3, 3] for k in turning]).reshape(-1, 3)
            arm[:, 2] = 0
            reach = np.linalg.norm(arm, axis=1)
            if (reach ** 2).sum() < 1e-6:
                break
            angles = np.clip(up * reach / (reach ** 2).sum(), -0.2, 0.35)
            if up < 0:
                angles *= min(1, fall / abs(angles).sum())
                fall -= abs(angles).sum()
            for k, flat, angle in list(zip(turning, arm, angles))[::-1]:
                if abs(angle) > 1e-5:
                    R = spin(unit(np.cross(flat, [0, 0, 1.0])), angle)
                    parts = below(k)
                    o = A[k, :3, :3] @ joints[k] + A[k, :3, 3]
                    A[parts, :3, :3] = R @ A[parts, :3, :3]
                    A[parts, :3, 3] = (A[parts, :3, 3] - o) @ R.T + o
    return A
