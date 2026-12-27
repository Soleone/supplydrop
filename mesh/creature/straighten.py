"""Lay a generated snake or lizard, or the snake half of a naga, out straight: head towards -Y, on the ground, at the length every later step is tuned for.
blender -b -P straighten.py -- in.glb folder snake|lizard|naga. Writes shape.blend, shape.npz and spine.npz, or reject.txt."""
import sys, heapq, numpy as np
from pathlib import Path
from mathutils.kdtree import KDTree
sys.path.insert(0, str(Path(__file__).parent))
from body import Reject, load, save
from fit import surface_points, clusters
from weights import step
from gate import torn
LENGTH = 1.5
# where the skull may end, as shares of the length
NECK = {'snake': (0.09, 0.14), 'naga': (0.02, 0.05), 'lizard': (0.13, 0.27)}
unit = lambda v: v / np.linalg.norm(v, axis=-1, keepdims=True)

def flood(cells, start):
    """Distance from one cell to every other through touching cells."""
    # Every cell gets one number, with room around the outermost ones so that no step ends up on the other side.
    size = np.ptp(cells, 0) + 3
    code = (np.array([size[1] * size[2], size[2], 1]) @ (cells - cells.min(0) + 1).T).tolist()
    ix = {c: i for i, c in enumerate(code)}
    steps = [(int((a * size[1] + b) * size[2] + c), (a * a + b * b + c * c) ** 0.5)
        for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1) if a or b or c]
    dist = [np.inf] * len(code)
    dist[start] = 0
    heap = [(0.0, start)]
    while heap:
        d, i = heapq.heappop(heap)
        if d > dist[i]:
            continue
        for step, length in steps:
            j = ix.get(code[i] + step)
            if j is not None and d + length < dist[j]:
                dist[j] = d + length
                heapq.heappush(heap, (d + length, j))
    return np.array(dist)

def smooth(x, n):
    k = np.hanning(2 * n + 3)[1:-1]
    x = np.concatenate([2 * x[:1] - x[n:0:-1], x, 2 * x[-1:] - x[-2:-n - 2:-1]])
    return np.stack([np.convolve(c, k / k.sum(), 'valid') for c in x.T], 1)

def resample(line, n):
    u = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    return np.stack([np.interp(np.linspace(0, u[-1], n), u, c) for c in line.T], 1)

def centreline(p, legs):
    """The middle of the body from snout to tail tip."""
    size = np.ptp(p, 0).max()
    cell = size / 90
    cells, inv = np.unique(np.floor(p / cell).astype(int), axis=0, return_inverse=True)
    inv = inv.ravel()
    far = lambda i: int(np.where(np.isinf(d := flood(cells, i)), -1, d).argmax())
    if legs:
        # A stretched leg can reach further than snout or tail, but only along the ground.
        low, high = (p[:, 2].min(), p[:, 2].max())
        raised = np.flatnonzero(p[:, 2] > low + 0.35 * (high - low))
        q = p[raised] - p[raised].mean(0)
        ahead = np.linalg.svd(q[:, :2], full_matrices=False)[2][0]
        # a snout has more skin around its tip than a tail; a raised knee beside the tail is not near enough to count
        skin = lambda a: (np.linalg.norm(q - q[a.argmax()], axis=1) < 0.12 * np.ptp(a)).sum()
        if skin(q[:, :2] @ -ahead) > skin(q[:, :2] @ ahead):
            ahead = -ahead
        end = inv[raised[(q[:, :2] @ ahead).argmax()]]
        tip = inv[(p[:, :2] @ ahead).argmin()]
    else:
        end = far(far(0))
    d = flood(cells, end)[inv] * cell
    if np.isinf(d).mean() > 0.01:
        raise Reject('This mesh is in several pieces')
    body = np.isfinite(d)
    if legs:
        # out to a foot and back is a detour on the way to the tail
        detour = d + flood(cells, tip)[inv] * cell
        body &= detour < 1.12 * detour.min()
        if not body.any():
            raise Reject('This mesh is in several pieces')
    p, d = (p[body], d[body])
    line, wide, slices = ([], [], [])
    for a in np.arange(0, d.max(), 1.5 * cell):
        q = p[(d >= a) & (d < a + 1.5 * cell)]
        if len(q) < 6:
            continue
        slices.append(q)
        # legs are clusters of their own; the body goes on from where it was
        l, n = clusters(q[:, :2], 1.5 * cell)
        near = min(range(n), key=lambda i: np.linalg.norm(q[l == i].mean(0) - line[-1]) if line else -(l == i).sum())
        q = q[l == near]
        line.append(q.mean(0))
        # as much skin as it has: the two tips of a forked tail are far apart, but thin
        wide.append(len(q))
    line, wide = (np.array(line), np.array(wide))
    n = len(line)
    # the head is thicker than the tip of the tail
    if not legs and wide[n // 50 + 1:n // 7].mean() < wide[-n // 7:-n // 50 - 1].mean():
        line, slices = line[::-1], slices[::-1]
    if not legs and sum(any(clusters(q[:, k], 1.5 * cell)[1] > 1 for k in ([0, 1], [0, 2], [1, 2])) for q in slices[-n // 5:]) > 0.05 * n:
        raise Reject('The tail of this mesh is forked')
    return resample(smooth(line, 3), 121)

def carried(ways):
    """What is up along a line that rises steeply in front: straight up at its last point, and from there it only turns as far as the line does."""
    out = [unit(np.cross(np.cross(ways[-1], [0, 0, 1.0]), ways[-1]))]
    for w in ways[-2::-1]:
        out.append(unit(out[-1] - w * (out[-1] @ w)))
    return np.array(out[::-1])

def under(left, ways):
    """What is up along the line below a human with that left side. Coils leave carried's answer turned against the human; the
    steep part makes up for it."""
    up = carried(ways)
    side = np.cross(ways[0], up[0])
    twist = np.arctan2(np.cross(side, left) @ ways[0], side @ left)
    steep = ways[::-1, 2] ** 2
    twist = (twist * np.cumsum(steep)[::-1] / steep.sum())[:, None]
    return up * np.cos(twist) + np.cross(ways, up) * np.sin(twist)

def along(p, line, flat, left=None):
    """For each point: how far along the line it is, and its offsets to the side and up. flat: only straighten in the ground plane.
    left: the left side of the human it carries, for a line that rises steeply."""
    c = line * [1, 1, 0] if flat else line
    q = p * [1, 1, 0] if flat else p
    t = np.diff(c, axis=0)
    size = np.linalg.norm(t, axis=1)
    u = np.r_[0, np.cumsum(size)]
    best = np.full(len(p), np.inf)
    s = np.zeros(len(p))
    for i in range(len(t)):
        h = (q - c[i]) @ t[i] / size[i] ** 2
        h = np.clip(h, -np.inf if i == 0 else 0, np.inf if i == len(t) - 1 else 1)
        d = np.linalg.norm(q - c[i] - h[:, None] * t[i], axis=1)
        k = d < best
        best[k] = d[k]
        s[k] = u[i] + h[k] * size[i]
    # frames that turn smoothly, so neighbors on two sides of a corner stay neighbors
    way = smooth(unit(np.gradient(c, axis=0)), 3)
    at = np.clip(s, 0, u[-1])
    pick = lambda x: np.stack([np.interp(at, u, k) for k in x.T], 1)
    w = unit(pick(way))
    side = unit(np.cross(w, pick(under(left, way)) if left is not None else [0, 0, 1.0]))
    off = q - pick(c)
    return (s, (off * side).sum(1), p[:, 2] if flat else (off * np.cross(side, w)).sum(1), u[-1])

def trunk(p, y, half, belly):
    """The trunk's half width at each point. What is well below a raised belly is beside the trunk, however close to the middle."""
    low = np.interp(p[:, 1], y, belly)
    return np.where((low > 0.06) & (p[:, 2] < 0.7 * low), 0.002, np.interp(p[:, 1], y, half))

def limbs(p, half):
    """The points of each of the four legs, or fewer: front left, hind left, front right, hind right. half: see trunk."""
    out = []
    for side in (1, -1):
        mine = np.flatnonzero(side * p[:, 0] > 1.25 * half)
        cells, inv = np.unique(np.floor(p[mine] / 0.02).astype(int), axis=0, return_inverse=True)
        inv = inv.ravel()
        parts = []
        left = np.ones(len(cells), bool)
        while left.any():
            found = np.isfinite(flood(cells, int(left.argmax())))
            left &= ~found
            parts.append(mine[found[inv]])
        # a leg reaches the ground, and is more than a speck
        parts = sorted((x for x in parts if p[x, 2].min() < 0.03 and len(x) > 0.004 * len(p)), key=len)[-2:]
        root = lambda x: p[x[np.argsort(abs(p[x, 0]) / half[x])[:len(x) // 10 + 1]], 1].mean()
        out += sorted(parts, key=root)
    return out

def loose_end(p, half):
    """Whether a leg has a part that ends in the air, like a forearm joined on by its middle. half as in limbs."""
    size = 0.014
    cells, inv = np.unique(np.floor(p / size).astype(int), axis=0, return_inverse=True)
    inv = inv.ravel()
    ix = {tuple(c): i for i, c in enumerate(cells)}
    near = [[j for o in np.ndindex(3, 3, 3) if (j := ix.get((x + o[0] - 1, y + o[1] - 1, z + o[2] - 1))) is not None] for x, y, z in cells]
    for leg in limbs(p, half):
        raised = set(inv[leg[p[leg, 2] > 0.05]])
        d = flood(cells, inv[leg[p[leg, 2].argmin()]])
        # From the farthest cell back to the foot: parts grow from their ends until they meet. The shorter one ends there.
        part = {}

        def end(i):
            while part[i] != i:
                i = part[i]
            return i
        for i in np.argsort(-d):
            ends = {end(j) for j in near[i] if j in part}
            part[i] = max(ends, key=d.__getitem__, default=i)
            for e in ends - {part[i]}:
                part[e] = part[i]
                if e in raised and np.isfinite(d[e]) and (d[e] - d[i]) * size > 0.042:
                    return True
    return False

def stiff_legs(v, f, was, half):
    """Laying the body straight bends whatever reaches out from it. Puts each leg back in its old shape where it joins the body."""
    p, q = (np.concatenate([x, x[f].mean(1)]) for x in (v, was))
    v = v.copy()
    for leg in limbs(p, half(p)):
        ratio = abs(p[leg, 0]) / half(p[leg])
        root = leg[ratio < np.percentile(ratio, 15)]
        a, b = (q[root].mean(0), p[root].mean(0))
        x, y = ((q[root] - a)[:, :2], (p[root] - b)[:, :2])
        t = np.arctan2((x[:, 0] * y[:, 1] - x[:, 1] * y[:, 0]).sum(), (x * y).sum())
        R = np.array([[np.cos(t), -np.sin(t), 0], [np.sin(t), np.cos(t), 0], [0, 0, 1]])
        # the vertices around the leg's points
        tree = KDTree(len(leg))
        for i, k in enumerate(leg):
            tree.insert(p[k], i)
        tree.balance()
        beside = np.flatnonzero(np.sign(v[:, 0]) == np.sign(b[0]))
        mine = beside[[tree.find(v[i])[2] < 0.02 for i in beside]]
        share = np.clip((abs(v[mine, 0]) / half(v[mine]) - 1.1) / 0.5, 0, 1)
        share = (share * share * (3 - 2 * share))[:, None]
        v[mine] = (1 - share) * v[mine] + share * ((was[mine] - a) @ R.T + b)
    return v

def longer_tail(v, p, legs, share):
    """A tail that points away from the painter comes out short. Where each place along the body goes when it gets this share of the
    whole length, and the vertices moved there; feet beside it stay with their hips."""
    root = max(np.percentile(p[leg[np.argsort(abs(p[leg, 0]))[:len(leg) // 6]], 1], 95) for leg in legs[1::2])
    ease = np.linspace(0, LENGTH - root, 200)
    much = share / (1 - share) * root / ease[-1] - 1
    if much <= 0:
        return v, lambda y: y
    rise = step(ease / (0.3 * ease[-1]))
    more = np.r_[0, np.cumsum((rise[1:] + rise[:-1]) / 2)]
    more *= much * ease[-1] / more[-1]
    goes = lambda y: y + np.interp(y - root, ease, more)
    tree = KDTree(sum(map(len, legs)))
    for i, x in enumerate(p[np.concatenate(legs)]):
        tree.insert(x, i)
    tree.balance()
    v = v.copy()
    behind = np.flatnonzero(v[:, 1] > root)
    free = step(np.array([tree.find(x)[2] for x in v[behind]]) / 0.03 - 0.3)
    v[behind, 1] += free * (goes(v[behind, 1]) - v[behind, 1])
    return v, goes

def main(src, out, kind):
    body, v, f = load(src)
    if reason := torn(v, f):
        raise Reject(reason)
    flat = kind == 'lizard'
    left = None
    if kind == 'naga':
        human = np.load(out / 'waist.npz')
        left = unit(human['Left'][0] - human['Right'][0])
    p = surface_points(v, f, 60000)
    line = centreline(p, flat)
    if flat:
        # Legs join the body from the side, so its back shows where its middle is.
        for _ in range(8):
            s, x, z, whole = along(p, line, True)
            side = unit(np.cross(unit(smooth(np.gradient(line * [1, 1, 0], axis=0), 3)), [0, 0, 1.0]))
            off = np.zeros(len(line))
            for i, a in enumerate(np.linspace(0, whole, len(line))):
                k = (abs(s - a) < 0.012 * whole) & (abs(x) < 0.09 * whole)
                core = z[k & (abs(x) < 0.04 * whole)]
                if len(core) > 8:
                    low, top = np.percentile(core, [2, 98])
                    back = x[k & (z > top - 0.35 * (top - low)) & (abs(x) < 0.7 * (top - low))]
                    off[i] = np.percentile(back, [4, 96]).mean() if len(back) > 8 else 0
            line = line + 0.7 * off[:, None] * side
            # Where a thigh sits high the back looks wider, so the line only bends as gently as a body does.
            t, trust = (np.linspace(-1, 1, len(line)), np.ones(len(line)))
            for _ in range(10):
                bend = np.stack([np.polyval(np.polyfit(t, c, 5, w=trust), t) for c in line.T], 1)
                trust = 1 / (1 + (np.linalg.norm((line - bend)[:, :2], axis=1) / (0.01 * whole)) ** 2)
            # past the tip of a curved tail it would bend on, towards a foot
            inside = np.flatnonzero([np.linalg.norm((p - c)[:, :2], axis=1).min() < 0.01 * whole for c in bend])
            line = resample(bend[inside[0]:inside[-1] + 1], len(line))
    # the skull is one bone, so it keeps its shape
    lo, hi = (int(k * 120) for k in NECK[kind])
    n = (lo + hi) // 2
    for _ in range(0 if flat else 3):
        # move each point to the middle of the slice across it; legs reach out of the slice on both sides
        s, x, z, whole = along(p, line, False, left)
        u = np.linspace(0, whole, len(line))
        near = [abs(s - a) < 0.012 * whole for a in u]
        r = np.array([np.median(np.hypot(x[k], z[k])) if k.sum() > 8 else 0 for k in near])
        r = np.array([np.median(r[max(0, i - 12):i + 13]) for i in range(len(r))])
        w = unit(smooth(np.gradient(line, axis=0), 3))
        side = unit(np.cross(w, under(left, w) if left is not None else [0, 0, 1.0]))
        up = np.cross(side, w)
        for i, k in enumerate(near):
            k = k & (np.hypot(x, z) < 2.2 * r[i])
            # the middle of a slice through an open mouth can be in either jaw
            if i > n and k.sum() > 8:
                line[i] += 0.7 * (np.percentile(x[k], [3, 97]).mean() * side[i] + np.percentile(z[k], [3, 97]).mean() * up[i])
        # The train of a skirt pulls the middle aside, a little more each time.
        line = resample(smooth(line, 3 if left is None else 16), len(line))
    if left is not None:
        # its front stands up straight below the waist
        waist = human['at']
        below = line[np.linalg.norm(line - waist, axis=1) > 0.14]
        line = resample(smooth(np.r_[waist + np.outer(np.linspace(0, 0.1, 9), [0, 0, -1.0]), resample(below, 111)], 2), len(line))
    c = line[1:n + 1].mean(0)
    w = np.linalg.svd(line[1:n + 1] - c)[2][0]
    line[:n + 1] = c + ((line[:n + 1] - c) @ w)[:, None] * w
    line = resample(smooth(line, 1 if flat else 4), len(line))
    raised = (line[0, 2] - line[:, 2].min()) / np.linalg.norm(np.diff(line, axis=0), axis=1).sum()
    s, x, z, whole = along(v, line, flat, left)
    k = LENGTH / np.ptp(s)
    was = v * k
    v = np.c_[x, s - s.min(), z] * k
    p = surface_points(v, f, 60000)
    u = np.linspace(0, LENGTH, 61)
    near = [p[abs(p[:, 1] - a) < 0.015 * LENGTH] for a in u]
    fill = lambda x: np.interp(u, u[np.isfinite(x)], x[np.isfinite(x)])
    if flat:
        # one that was built tilted gets all its feet on the ground
        front, hind = (p[(p[:, 1] > a * LENGTH) & (p[:, 1] < b * LENGTH)] for a, b in ((0.13, 0.42), (0.42, 0.75)))
        (_, y0, z0), (_, y1, z1) = (q[q[:, 2].argmin()] for q in (front, hind))
        if abs(z1 - z0) > 0.02:
            v[:, 2] -= (z1 - z0) / (y1 - y0) * (v[:, 1] - y0)
        v[:, 2] -= v[:, 2].min()
        floor = np.zeros(61)
    else:
        # a snake lies on its belly all the way
        floor = fill(np.array([np.percentile(q[:, 2], 0.5) if len(q) > 8 else np.nan for q in near]))
        floor = smooth(floor[:, None], 2)[:, 0]
        floor[:n // 2] = floor[n // 2]
        v[:, 2] -= np.interp(v[:, 1], u, floor)
        v[:, 2] -= min(np.percentile(v[:, 2], 0.05), 0)
    p = surface_points(v, f, 60000)
    near = [p[abs(p[:, 1] - a) < 0.012 * LENGTH] for a in u]
    core = [q[abs(q[:, 0]) < 0.02 * LENGTH][:, 2] for q in near]
    low, high = (fill(np.array([np.percentile(z, k) if len(z) > 8 else np.nan for z in core])) for k in (3, 97))
    mid = (low + high) / 2
    lo, hi = (int(k * 60) for k in NECK[kind])
    if flat:
        # feet beside the body are below it
        near = [q[abs(q[:, 2] - m) < 0.4 * h] for q, m, h in zip(near, mid, high - low)]
    half = fill(np.array([np.percentile(abs(q[:, 0]), 85) if len(q) > 8 else np.nan for q in near]))
    if flat:
        # Legs join the trunk above the lower flanks, so where it is much wider than those, that is legs. The trunk's width lies between the slices around them.
        flank = fill(np.array([np.percentile(x, 25) if len(x := abs(q[abs(q[:, 2] - a - 0.25 * h) < 0.1 * h, 0])) > 8 else np.nan for q, a, h in zip(near, low, high - low)]))
        leg = half > np.maximum(1.5 * flank, 0.04 * LENGTH)
        # and where the belly drops for a moment, that is a foot under it
        leg |= [z < 0.6 * min(low[max(i - 8, 0):i + 1].max(), low[i:i + 9].max()) for i, z in enumerate(low)]
        leg = np.convolve(leg, [1, 1, 1], 'same') > 0
        half, low = (np.interp(u, u[~leg], x[~leg]) for x in (half, low))
    else:
        neck = lo + int(np.argmin(smooth(half[:, None], 1)[lo:hi + 1, 0]))
    if flat:
        v = stiff_legs(v, f, was, lambda p: trunk(p, u, half, low))
        v[:, 2] -= v[:, 2].min()
        p = surface_points(v, f, 60000)
        wide = trunk(p, u, half, low)
        legs = [len(leg) for leg in limbs(p, wide)]
        if len(legs) < 4:
            raise Reject('This mesh does not stand on four separate legs')
        if any(min(pair) < 0.7 * max(pair) for pair in zip(legs[:2], legs[2:])):
            raise Reject('The left and right legs of this mesh do not match')
        if loose_end(p, wide):
            raise Reject('A leg of this mesh is put together wrong')
        # the neck ends where the front legs join the body; an open mouth can look as wide as legs do
        joint = min(np.percentile(q[abs(q[:, 0]) < np.percentile(abs(q[:, 0]), 15), 1], 5) for q in (p[leg] for leg in limbs(p, wide)[::2]))
        neck = int(np.clip(joint / LENGTH * 60 - 1, lo, hi))
        v, goes = longer_tail(v, p, limbs(p, wide), 0.4)
        k = LENGTH / goes(LENGTH)
        v *= k
        half, mid, low = (k * np.interp(u, k * goes(u), x) for x in (half, mid, low))
        neck = max(round(k * neck), 1)
    v[:, 1] -= LENGTH / 2
    print('neck at', round(neck / 60, 3), 'half width', half[::6].round(3), 'middle', mid[::6].round(3), 'size', np.ptp(v, 0).round(3))
    save(body, v, out / 'shape.blend')
    np.savez(out / 'shape.npz', v=v, f=f)
    np.savez(out / 'spine.npz', y=u - LENGTH / 2, half=half, mid=mid, belly=low, raised=raised, head=np.array([0, u[neck] - LENGTH / 2, mid[neck]]))

if __name__ == '__main__':
    src, out, kind = sys.argv[sys.argv.index('--') + 1:]
    try:
        main(src, Path(out), kind)
    except Reject as reason:
        (Path(out) / 'reject.txt').write_text(str(reason))
