"""Finds the bones of a creature of any shape in the volume of its mesh, and which skin each one moves.
The mesh is filled with small cells. The thickest place is the middle of the body. The way from there to the farthest cell, through the
middle of the flesh, is the first branch; what lies around it is done, and the farthest cell that is left starts the next branch, until
nothing sticks out any more (TEASAR, Sato 2000). So every leg, horn or tail that a mesh has gets its bones, however many there are.
usage: python skeleton.py in.npz out.npz faces [patches.npz hard.json way]    in: v, f. faces: front, left, right or back, the side its face is on, or unknown. patches.npz: from patches.py, hard.json: its hard parts, way: how it moves, as in act.py. out: v, turned to face -Y with its soles at Z=0, joints, parents, skin, feet, sockets,
and of an open mouth: hinge, jaw (its share in each point of the skin), open and yaw in degrees, long"""
import json
import sys
from pathlib import Path
import numpy as np
from scipy import ndimage
from scipy.sparse import block_diag, coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from hard import far
from weights import step

CELLS = 120
AROUND = np.array([o for o in np.ndindex(3, 3, 3) if o > (1, 1, 1)]) - 1

def points(v, f, n):
    t = v[f]
    area = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    r = np.random.default_rng(0)
    b = r.random((n, 2))
    b[b.sum(1) > 1] = 1 - b[b.sum(1) > 1]
    t = t[r.choice(len(f), n, p=area / area.sum())]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    return t[:, 0] + b[:, :1] * (t[:, 1] - t[:, 0]) + b[:, 1:] * (t[:, 2] - t[:, 0]), n / np.linalg.norm(n, axis=1, keepdims=True)

def seen(wall, normal):
    """For each cell in how many directions it sees the back of the skin, less those in which it sees the front, and in how many it sees any."""
    votes, shut = np.zeros(wall.shape, np.int8), np.zeros(wall.shape, np.int8)
    for axis in range(3):
        for way in (1, -1):
            w, n = (np.moveaxis(x, axis, 0)[::-way] for x in (wall, normal[axis]))
            last = np.zeros(w.shape[1:])
            out = np.zeros(w.shape, np.int8)
            for i in range(len(w)):
                last = np.where(w[i], n[i] * way, last)
                out[i] = np.sign(np.where(abs(last) > 0.15, last, 0))
            votes += np.moveaxis(out[::-way], 0, axis)
            shut += np.moveaxis(np.maximum.accumulate(w)[::-way], 0, axis)
    return votes, shut

def inside(wall, normal):
    """The cells that see the back of the skin in most directions, or skin in all but one, so neither a hole nor an open mouth or door empties the body."""
    votes, shut = seen(wall, normal)
    return (votes >= 3) | (shut >= 5)

class Volume:

    def __init__(self, v, f):
        self.cell = np.ptp(v, 0).max() / CELLS
        self.low = v.min(0) - 3 * self.cell
        p, n = points(v, f, 1500000)
        p = np.floor((p - self.low) / self.cell).astype(int)
        wall, normal = np.zeros(p.max(0) + 4, bool), np.zeros((3, *(p.max(0) + 4)))
        wall[tuple(p.T)] = True
        for k in range(3):
            np.add.at(normal[k], tuple(p.T), n[:, k])
        normal /= np.maximum(np.linalg.norm(normal, axis=0), 1e-9)
        solid = ndimage.binary_fill_holes(wall | inside(wall, normal))
        parts, n = ndimage.label(solid, np.ones((3, 3, 3)))
        if n > 1:
            solid = parts == 1 + ndimage.sum(solid, parts, range(1, n + 1)).argmax()
        self.at = np.argwhere(solid)
        self.r = ndimage.distance_transform_edt(solid)[tuple(self.at.T)]
        ix = np.full(solid.shape, -1)
        ix[tuple(self.at.T)] = np.arange(len(self.at))
        a, b, d = [], [], []
        for o in AROUND:
            to = ix[tuple((self.at + o).T)]
            on = to >= 0
            a.append(np.flatnonzero(on)), b.append(to[on]), d.append(np.full(on.sum(), np.linalg.norm(o)))
        self.a, self.b, self.d = map(np.concatenate, (a, b, d))
        self.even = self.graph(np.ones(len(self.at)))

    def graph(self, cost):
        n = len(self.at)
        return coo_matrix((self.d * (cost[self.a] + cost[self.b]) / 2, (self.a, self.b)), (n, n)).tocsr()

    def place(self, i):
        return self.low + (self.at[i] + 0.5) * self.cell

def soles(vol):
    """Which patch of the ground each cell stands on, or -1, and -2 for a long one, on which a snake lies or a toad sits."""
    # two hooves of one foot meet just above the ground, two feet only in the body
    up = vol.at[:, 2] - vol.at[:, 2].min()
    # and the belly of one that is low and long doesn't join its feet
    high = min(0.09 * CELLS, 0.22 * up.max())
    low = np.flatnonzero(up < high)
    _, patch = connected_components(vol.even[low][:, low])
    out = np.full(len(vol.at), -1)
    for k in range(patch.max() + 1):
        on = low[patch == k]
        out[on[up[on] < high * 2 / 3]] = k if np.ptp(vol.at[on], 0).max() < 0.42 * CELLS else -2
    return out

def around(vol, path, wide):
    """The cells within reach of a path, each of whose cells reaches this far."""
    most, n = wide.max(), len(vol.at)
    hub = coo_matrix((most - wide + 1e-3, (np.full(len(path), n), path)), (n + 1, n + 1))
    return np.isfinite(dijkstra(block_diag([vol.even, [[0]]], 'csr') + hub.tocsr(), False, n, limit=most)[:-1])

def branches(vol):
    """Paths of cells from the body outwards, each with the path it starts from, and whether it ends in a foot."""
    sole = soles(vol)
    mid = vol.r.argmax()
    # the way through the middle is cheap
    cost = 1 + 60 * (1 - np.minimum(vol.r / vol.r.max(), 1)) ** 8 + 6 / vol.r
    far = dijkstra(vol.even, False, mid)
    dear = vol.graph(cost)
    before = dijkstra(dear, False, mid, return_predecessors=True)[1]
    left, on, paths = np.isfinite(far), np.full(len(vol.at), -1), []
    while left.any():
        tip = np.flatnonzero(left)[far[left].argmax()]
        path = [tip]
        while on[path[-1]] < 0 and path[-1] != mid:
            path.append(before[path[-1]])
        path = path[::-1]
        start = on[path[0]]
        # what is thicker than the branch it hangs on is not told apart from it
        root = vol.r[path[0]]
        out = np.linalg.norm(vol.at[path] - vol.at[path[0]], axis=1) > root
        # the corner of a box is no limb, but a tortoise stands on legs as short as that
        if not paths or out.sum() > max(0.045 * CELLS, (0.3 if sole[tip] != -1 else 0.9) * root):
            for i in path:
                if on[i] < 0:
                    on[i] = len(paths)
            paths.append((path, start, sole[tip] != -1))
            # its other toes are no legs
            if sole[tip] >= 0:
                left &= sole != sole[tip]
            elif sole[tip] == -2:
                left &= (sole != -2) | (np.linalg.norm(vol.at - vol.at[tip], axis=1) > 0.14 * CELLS)
        # what lies around it is done: a paw with its toes, a whole wing. Measured through the flesh, so the leg beside it isn't.
        away = np.r_[0, np.cumsum(np.linalg.norm(np.diff(vol.at[path], axis=0), axis=1))] * (start >= 0)
        thin = vol.r < 0.022 * CELLS
        # but under a low body what stands on the ground by itself is one of many legs
        apart = (sole >= 0) & (sole != sole[tip]) & (np.ptp(vol.at[:, 2]) < 0.35 * CELLS)
        for share, part in ((0.15, True), (0.4, thin[path]), (0.9, thin[path] & thin[tip])):
            wide = np.maximum(1.35 * vol.r[path] + 2.5, share * away * part)
            done = around(vol, path, wide)
            left &= ~(done & (thin | (share < 0.9)) & ~apart)
    # beside a belly on the ground only what sticks out on both sides is a leg
    across = vol.at[:, 0].min() + vol.at[:, 0].max()
    tips = np.array([vol.at[path[-1]] for path, _, _ in paths])
    def foot(k):
        tip, low = tips[k], sole[paths[k][0][-1]]
        twin = [across - tip[0], *tip[1:]]
        return low >= 0 or low == -2 and abs(tip[0] - twin[0]) > 0.1 * CELLS and any(np.linalg.norm(tips[j] - twin) < 0.12 * CELLS and paths[j][2] for j in range(len(paths)) if j != k)
    return [(path, start, foot(k)) for k, (path, start, _) in enumerate(paths)]

def bends(line, count):
    """Where a path bends the most: count places between its ends, so that straight pieces fit it best."""
    n = len(line)
    def off(i, j):
        way = line[j] - line[i]
        way = way / max(np.linalg.norm(way), 1e-9)
        d = line[i:j + 1] - line[i]
        return ((d - np.outer(d @ way, way)) ** 2).sum()
    pick = np.unique(np.linspace(0, n - 1, min(n, 28)).astype(int))
    short = max(2, len(pick) // (2 * count + 3))
    best = {(0, 0): (0, [])}
    for k in range(1, count + 2):
        for j in range(1, len(pick)):
            for i in range(0 if k == 1 else short, j - short + 1):
                if (k - 1, i) in best:
                    c = best[k - 1, i][0] + off(pick[i], pick[j])
                    if c < best.get((k, j), (np.inf,))[0]:
                        best[k, j] = c, best[k - 1, i][1] + [pick[j]]
    found = best.get((count + 1, len(pick) - 1))
    return found[1][:-1] if found else []

def bones(vol, paths):
    """Joints, their parents, which of them are feet, and for the end of each part in which joint it gets thinner than what it hangs on."""
    big = CELLS
    starts = {}
    for k, (path, start, _) in enumerate(paths):
        if start >= 0:
            starts.setdefault(start, []).append(path[0])
    sockets = {}
    joints, parents, of = [vol.at[paths[0][0][0]]], [-1], {paths[0][0][0]: 0}
    for k, (path, start, foot) in enumerate(paths):
        line, r = ndimage.uniform_filter1d(vol.at[path].astype(float), 5, axis=0, mode='nearest'), vol.r[path]
        far = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
        marks = {path.index(i) for i in starts.get(k, []) if path.index(i) > 0}
        # where it comes out of the body it hangs on
        first = 0
        if start >= 0 or foot:
            # the first place from which it stays about as thin as its outer half, past knees and paws
            thin = r < 1.7 * np.median(r[len(path) // 2:])
            stays = ndimage.minimum_filter1d(thin, 7, origin=-3, mode='nearest')[:len(path) * 3 // 4]
            first = int(stays.argmax())
            if first:
                marks.add(first)
        long = far[-1] - far[first]
        marks |= {first + b for b in bends(line[first:], 2 if long > 0.16 * big else 1 if long > 0.07 * big else 0)}
        marks.add(len(path) - 1)
        marks = sorted(marks)
        # no two joints on top of each other, except where a branch starts
        need = {path.index(i) for i in starts.get(k, [])} | {len(path) - 1, first}
        kept = [0]
        for m in marks:
            if far[m] - far[kept[-1]] > 0.03 * big or m in need and far[m] - far[kept[-1]] > 0.012 * big:
                kept.append(m)
            elif m in need and kept[-1] not in need and kept[-1]:
                kept[-1] = m
        # long pieces bend in more places
        full = []
        for a, b in zip(kept, kept[1:]):
            more = int((far[b] - far[a]) // (0.13 * big))
            full += [int(np.searchsorted(far, far[a] + (far[b] - far[a]) * (i + 1) / (more + 1))) for i in range(more)] + [b]
        last = of[path[0]] if path[0] in of else of[min((i for i in of if i in set(paths[start][0])), key=lambda i: np.linalg.norm(vol.at[i] - vol.at[path[0]]))]
        for m in full:
            joints.append(line[m])
            parents.append(last)
            last = len(joints) - 1
            of[path[m]] = last
            if first and m >= first:
                sockets.setdefault(k, last)
        for i in starts.get(k, []):
            if i not in of:
                near = min((j for j in of if j in set(path)), key=lambda j: np.linalg.norm(vol.at[j] - vol.at[i]))
                of[i] = of[near]
    return np.array(joints, float), np.array(parents), [of[path[-1]] for path, _, foot in paths if foot], [(of[paths[k][0][-1]], joint) for k, joint in sockets.items()]

def shares(vol, joints, parents, v):
    """How much each joint moves each point of the skin, by how far its bone is through the flesh."""
    n = len(joints)
    kids = [np.flatnonzero(parents == i) for i in range(n)]
    tree = cKDTree(vol.at)
    way = np.full((n, len(vol.at)), np.inf, np.float32)
    for i in range(n):
        ends = [joints[k] for k in kids[i]]
        if not ends:
            continue
        # the bone to a child belongs to the joint it turns about
        line = np.concatenate([np.linspace(joints[i], e, max(int(np.linalg.norm(e - joints[i])), 2) + 1)[:-1] for e in ends])
        seeds = np.unique(tree.query(line)[1])
        way[i] = dijkstra(vol.even, False, seeds, min_only=True)
    near = way.min(0)
    r = np.maximum(near, 1.5)
    w = np.exp(-((way - near) / (0.45 * r)) ** 2)
    w[~np.isfinite(way)] = 0
    # evened out through the flesh, not across the air
    m = coo_matrix((np.ones(2 * len(vol.a)), (np.r_[vol.a, vol.b], np.r_[vol.b, vol.a])), (len(vol.at),) * 2).tocsr()
    count = np.asarray(m.sum(1)).ravel()[:, None]
    w = (w / np.maximum(w.sum(0), 1e-9)).T
    for _ in range(20):
        w = 0.4 * w + 0.6 * (m @ w) / count
    d, i = tree.query((v - vol.low) / vol.cell - 0.5, 4)
    k = 1 / np.maximum(d, 0.1)
    skin = (w[i] * (k / k.sum(1, keepdims=True))[..., None]).sum(1)
    return skin / skin.sum(1, keepdims=True)

def let_go(v, f, parents, skin):
    """Takes from each branch the skin it only got by coming close, such as fingers beside a thigh: what is far from the rest of it along the skin."""
    forks = np.bincount(parents[1:], minlength=len(parents)) > 1
    branch = np.arange(len(parents))
    for k in range(1, len(parents)):
        if not forks[parents[k]]:
            branch[k] = branch[parents[k]]
    edges = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    spot = np.unique(np.round(v, 5), axis=0, return_inverse=True)[1].ravel()
    def pieces(e):
        return connected_components(coo_matrix((np.ones(len(e)), spot[e].T), (spot.max() + 1,) * 2), False)[1][spot]
    whole, size, was, skin = pieces(edges), np.ptp(v, 0).max(), skin, skin.copy()
    for b in np.unique(branch):
        its = skin[:, branch == b].sum(1)
        on = its > 0.5
        if on.any():
            island = pieces(edges[on[edges].all(1)])
            on &= island == np.bincount(island[on]).argmax()
            # a loose piece such as a tooth has no way along the skin to the rest
            there = whole == whole[on.argmax()]
            skin[np.ix_(there, branch == b)] *= 1 - step((far(v, f, on)[there] / size - 0.1) / 0.1)[:, None]
    skin = np.where(skin.sum(1, keepdims=True) > 1e-6, skin, was)
    return skin / skin.sum(1, keepdims=True)

def facing(v, f, known=False):
    """How far a creature has to turn, in radians, to look towards -Y: its two sides mirror each other then. Mesh models mostly put its
    front there already, so only one that stands across is asked which of its ends is the thick one. What lies there long and low, such as
    a snake, may curve so that no plane mirrors it: it looks along its length, with its thick end ahead. known: its face is somewhere
    ahead already, so it turns no further than half way to a side."""
    p = points(v, f, 6000)[0]
    p = p - (p.min(0) + p.max(0)) / 2
    tree = cKDTree(p)
    big = np.ptp(p, 0).max()
    axes = np.linalg.svd(p[:, :2] - p[:, :2].mean(0), full_matrices=False)[2]
    wide, long = np.sort(np.ptp(p[:, :2] @ axes.T, axis=0))
    if long > 3 * wide and np.ptp(p[:, 2]) < 0.2 * long:
        way = axes[0] * (-1 if axes[0, 1] > 0 else 1)
        # the same amount of skin reaches less far on a blunt end, also on one that is split like a mouth or a tail fin
        ahead = p[:, :2] @ way
        way = -way if not known and np.ptp(ahead[ahead < np.quantile(ahead, 0.08)]) < 0.9 * np.ptp(ahead[ahead > np.quantile(ahead, 0.92)]) else way
        return -np.arctan2(way[0], -way[1])
    def lopsided(a, few=4):
        q, n = p[::few], np.array([np.cos(a), np.sin(a), 0])
        side = q @ n
        return min(np.minimum(tree.query(q - 2 * np.outer(side - m, n))[0], 0.06 * big).mean() for m in np.median(side) + big * np.linspace(-0.04, 0.04, 5))
    turns = np.radians(np.arange(-55, 56, 5) if known else np.arange(-90, 90, 5))
    best = turns[np.argmin([lopsided(a) + 0.0006 * big * abs(np.sin(a)) for a in turns])]
    fine = best + np.radians(np.arange(-4, 5))
    best = fine[np.argmin([lopsided(a, 2) for a in fine])]
    ahead = p @ [np.sin(best), -np.cos(best), 0]
    def thick(end):
        q = p[ahead * end > np.quantile(ahead * end, 0.96)]
        return np.sqrt(np.linalg.eigvalsh(np.cov(q.T))[:2].sum())
    if not known and abs(best) > np.radians(60) and thick(-1) > thick(1):
        best += np.pi
    return -best

# how far what looks there turns to look ahead
SIDES = dict(front=0, left=-90, right=90, back=180)

def turned(v, a):
    return v @ np.array([[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]])

def level(v, joints, feet):
    """Tips a creature by the few degrees that put all its feet on the ground."""
    if len(feet) < 3:
        return v, joints
    p = joints[feet]
    a, b, _ = np.linalg.lstsq(np.c_[p[:, :2], np.ones(len(p))], p[:, 2], rcond=None)[0]
    n = np.array([-a, -b, 1]) / np.sqrt(a * a + b * b + 1)
    if n[2] < np.cos(np.radians(8)):
        return v, joints
    x = np.cross(n, [0, 0, 1])
    k = np.array([[0, -x[2], x[1]], [x[2], 0, -x[0]], [-x[1], x[0], 0]])
    R = np.eye(3) + k + k @ k / (1 + n[2])
    return v @ R.T, joints @ R.T

def skeleton(v, f):
    vol = Volume(v, f)
    paths = branches(vol)
    joints, parents, feet, sockets = bones(vol, paths)
    skin = let_go(v, f, parents, shares(vol, joints, parents, v))
    return vol.low + (joints + 0.5) * vol.cell, parents, skin, feet, sockets

def open_mouth(v, f, joints, parents, skin, feet, sockets, skull=None):
    from anatomy import Anatomy
    from gape import mouth
    a = Anatomy(v, joints, parents.tolist(), skin, feet, sockets, skull)
    head = v[a.under[a.skull]] if a.head is not None and a.under[a.skull].any() else v
    way = np.array([0, -1.0, 0])
    if a.head is not None:
        neck = a.path(a.head)
        behind = [k for k in neck if np.linalg.norm(joints[k] - joints[a.head]) > 0.12 * np.ptp(v, 0).max()]
        # the bones of a head that hangs can point anywhere, its skin lies ahead of its neck
        way = joints[a.head] - joints[behind[-1] if behind else neck[0]] if skull is None else np.median(head, 0) - joints[skull]
        way = way if np.linalg.norm(way[:2]) > 0.05 else np.array([0, -1.0, 0])
    return mouth(v, f, head, way)

def fit(v, f, hard=None, crawls=False, faces='unknown', head=None):
    """All that is written to out.npz. hard: which hard part each point of the skin belongs to, and those parts.
    head: whether it is on its head."""
    v = turned(v, np.radians(SIDES.get(faces, 0)))
    v = turned(v, facing(v, f, faces in SIDES))
    joints, parents, skin, feet, sockets = skeleton(v, f)
    if hard:
        from hard import carry, lid, off_legs, on_one_side, stiffen
        hard = off_legs(v, hard[0], parents, skin, feet), hard[1]
        joints, parents, skin, feet, sockets = stiffen(v, f, joints, parents, skin, feet, sockets, *hard)
    top = None
    # armor that runs from its head over its back holds them together, so its head has no neck to turn on
    shares = [head[hard[0] == i].mean() for i in np.unique(hard[0][hard[0] >= 0])] if hard and head is not None else []
    if head is not None and not any(0.1 < share < 0.9 for share in shares):
        from hard import skull
        joints, parents, skin, feet, sockets, top = skull(v, f, joints, parents, skin, feet, sockets, head, hard[0] if hard else np.full(len(v), -1))
    v, joints = level(v, joints, feet)
    # its middle over the origin, its soles on the ground
    place = np.r_[(v[:, :2].min(0) + v[:, :2].max(0)) / 2, v[:, 2].min()]
    v, joints = v - place, joints - place
    carried = {} if top is None else dict(skull=top)
    if crawls and hard and (laid := carry(v, joints, parents, skin, feet, sockets, hard[0])):
        joints, parents, skin, feet, sockets, *carried = laid
        carried = dict(zip(('carried', 'load'), carried))
    opens = hard and lid(v, f, *hard) or open_mouth(v, f, joints, parents, skin, feet, sockets, carried.get('skull')) or {}
    if 'lid' in opens:
        # the lining that turned out to be the lid's is as stiff as the rest of it
        stiff = opens['part'] >= 0
        skin[stiff & (hard[0] < 0)] = skin[np.argmax(stiff & (hard[0] >= 0) & (opens['lid'] == 1))]
    if hard and 'jaw' in opens:
        opens = opens | dict(jaw=on_one_side(v, f, hard[0], opens['jaw']))
    return dict(v=v, joints=joints, parents=parents, skin=skin, feet=np.array(feet, int), sockets=np.array(sockets, int).reshape(-1, 2), **((dict(part=hard[0]) if hard else {}) | opens | carried))

if __name__ == '__main__':
    source, out, faces, *chosen = sys.argv[1:]
    d = np.load(source)
    v, hard, way, head = d['v'].astype(float), None, None, None
    if chosen:
        from hard import on_skin
        patches, found, way = chosen
        patches, found = np.load(patches), json.loads(Path(found).read_text())
        part = on_skin(v, patches, found['parts'])
        hard = (part, found['parts']) if (part >= 0).any() else None
        head = on_skin(v, patches, [dict(patches=found['skull'])]) == 0 if found['skull'] else None
    np.savez(out, **fit(v, d['f'], hard, way == 'crawls', faces, head))
