"""The parts of a creature that can't bend, such as a shell or a chest with its lid: each hangs on one joint alone, so it keeps its
shape whatever the rest does."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from weights import step, unit

# how far from a hard part the flesh still goes with it, as a share of the creature's size
GRIP = 0.035

def on_skin(v, patches, parts):
    """Which of the parts each point of the skin belongs to, or -1. patches: the skin they were chosen on, whatever its size."""
    patch, v_, f_ = patches['patch'], patches['v'], patches['f']
    label = np.full(patch.max() + 1, -1)
    for i, part in enumerate(parts):
        label[part['patches']] = i
    # a patch far from the rest of its part, such as a toe taken for the chest, goes with what lies around it
    area = np.bincount(patch[f_[:, 0]], np.linalg.norm(np.cross(v_[f_[:, 1]] - v_[f_[:, 0]], v_[f_[:, 2]] - v_[f_[:, 0]]), axis=1), len(label))
    e = np.concatenate([patch[f_[:, [0, 1]]], patch[f_[:, [1, 2]]], patch[f_[:, [2, 0]]]])
    touch = coo_matrix((np.ones(len(e)), e.T), (len(label),) * 2).tocsr()
    touch = touch + touch.T
    touch.setdiag(0)
    a, b = touch.nonzero()
    same = label[a] == label[b]
    _, island = connected_components(coo_matrix((np.ones(same.sum()), (a[same], b[same])), touch.shape), False)
    size = np.bincount(island, area)
    for i in range(len(parts)):
        mine = np.unique(island[label == i])
        for k in mine[size[mine] < 0.1 * size[mine].max(initial=0)]:
            on = island == k
            beside = np.bincount(label[~on] + 1, np.asarray(touch[on].sum(0)).ravel()[~on], len(parts) + 1)
            beside[i + 1] = 0
            if beside.any():
                label[on] = beside.argmax() - 1
    place = lambda p: (p - (p.min(0) + p.max(0)) / 2) / np.ptp(p, 0).max()
    return label[patch[cKDTree(place(v_)).query(place(v))[1]]]

def far(v, f, on):
    """How far each point is from these, along the skin."""
    spot = np.unique(np.round(v, 5), axis=0, return_inverse=True)[1].ravel()
    e = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    web = coo_matrix((np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1) + 1e-9, (spot[e[:, 0]], spot[e[:, 1]])), (spot.max() + 1,) * 2).tocsr()
    return np.minimum(dijkstra(web, False, np.unique(spot[on]), min_only=True)[spot], np.ptp(v, 0).max())

def off_legs(v, part, parents, skin, feet):
    """The part of each point without the pieces of legs that came along with it, as a patch may reach from a body onto a leg. A leg that is hard all over stays so, and a part that is all on a leg, like a pincer."""
    was, part, forks = part, part.copy(), np.bincount(parents[1:], minlength=len(parents)) > 1
    for foot in feet:
        leg = [foot]
        while parents[leg[-1]] >= 0 and not forks[parents[leg[-1]]]:
            leg.append(parents[leg[-1]])
        # the joint at its hip moves some of the body too
        on = skin[:, leg[:-1]].sum(1) > 0.5
        if on.any() and (part[on] >= 0).mean() < 0.7:
            whole = [i for i in np.unique(part[part >= 0]) if on[part == i].mean() > 0.8]
            part[on & ~np.isin(part, whole)] = -1
    # the joints of short legs also move some of the body, which lies within the rest of it
    for i in np.unique(part[part >= 0]):
        box, lost = v[part == i], (was == i) & (part < 0)
        part[lost & (v >= box.min(0) - 1e-6).all(1) & (v <= box.max(0) + 1e-6).all(1)] = i
    return part

def stiffen(v, f, joints, parents, skin, feet, sockets, part, parts):
    """Gives each hard part one joint: the first of those that lie in it, which stands for all of them. What hinges on another part goes with that one here."""
    parents, skin = parents.copy(), skin.copy()
    names = [p['name'] for p in parts]
    base = [names.index(p['hingedOn']) if p.get('hingedOn') else i for i, p in enumerate(parts)]
    whole = np.where(part >= 0, np.array(base)[part], -1)
    way = lambda k: [k] + (way(parents[k]) if parents[k] >= 0 else [])
    depth = [len(way(k)) for k in range(len(parents))]
    held = {i: skin[whole == i].sum(0) for i in np.unique(whole[whole >= 0])}
    total, to = np.maximum(skin.sum(0), 1e-9), np.arange(len(parents))
    owner = np.array([max(held, key=lambda i: held[i][k]) for k in range(len(parents))])
    firsts, ends = [], []
    for i, much in held.items():
        inside = np.flatnonzero((owner == i) & (much / total > 0.5))
        inside = inside if len(inside) else np.array([much.argmax()])
        first = min(inside, key=lambda k: (depth[k], -much[k]))
        to[inside] = first
        # the end of a limb still says how far its pincer reaches
        below = [k for k in feet if first in way(k)]
        if len(below) == 1 and below[0] != first and parents[first] >= 0:
            to[below[0]] = below[0]
            ends += below
        firsts.append(first)
        on = whole == i
        skin[on] = 0
        skin[on, first] = 1
        near = 1 - step(far(v, f, on) / (GRIP * np.ptp(v, 0).max()))
        flesh = whole < 0
        skin[flesh] *= 1 - near[flesh, None]
        skin[flesh, first] += near[flesh]
    # what grew out of a hard part, like the bones of a lid's corners, moves nothing any more
    carried = np.zeros(len(to))
    np.add.at(carried, to, skin.sum(0))
    for k in sorted(range(len(to)), key=lambda k: -depth[k]):
        if to[k] == k and parents[k] >= 0:
            carried[to[parents[k]]] += carried[k]
    carried[ends] = 1
    empty = (carried < 1) & np.isin(to[parents], firsts) & (parents >= 0)
    to = np.where(empty[to], to[parents[to]], to)
    return merge(to, joints, parents, skin, feet, sockets)

def whole_head(v, f, on):
    """The skin of a head with what only hangs on it, like the tip of an ear that was overlooked."""
    spot = np.unique(np.round(v, 5), axis=0, return_inverse=True)[1].ravel()
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    off = spot[e[~on[e].any(1)]]
    island = connected_components(coo_matrix((np.ones(len(off)), off.T), (spot.max() + 1,) * 2), False)[1][spot]
    rim = e[on[e[:, 0]] != on[e[:, 1]]]
    beside = np.unique(island[np.where(on[rim], rim[:, ::-1], rim)[:, 0]])
    sizes = np.bincount(island[~on], minlength=island.max() + 1)
    # the biggest of them is the body
    return on | np.isin(island, beside[beside != sizes.argmax()]) & ~on

def skull(v, f, joints, parents, skin, feet, sockets, on, part):
    """A head is one bone that turns where it meets its neck, whatever way the skeleton went to its forehead or its nose. Only a jaw, which
    is found later, still moves in it. on: the skin of the head. part: the hard part of each point. Returns the skeleton, and that bone if there is one."""
    on = whole_head(v, f, on)
    def way(k):
        return [k] + (way(parents[k]) if parents[k] >= 0 else [])
    walks = {j for foot in feet for j in way(foot)}
    total = skin.sum(0)
    head = {k for k in range(len(parents)) if k not in walks and total[k] > 0 and skin[on, k].sum() > 0.5 * total[k]}
    # the end of a row of joints moves nothing itself
    head |= {k for k in range(len(parents)) if total[k] == 0 and parents[k] in head}
    if not head:
        return joints, parents, skin, feet, sockets, None
    # the thickest way to it is its neck, and what else leads there is part of that
    neck = max((way(k)[::-1] for k in head), key=lambda line: total[[k for k in line if k not in head]].sum())
    first = next(k for k in neck if k in head)
    # the bone that leads into it may also move the neck or the shoulders, and then goes on doing so
    leads = skin[~on][:, list(head)].sum() > 0.2 * total[list(head)].sum()
    neck = [k for k in neck[:neck.index(first) + leads] if k not in walks]
    to = np.arange(len(parents))
    to[list(head)] = first
    reach = [k for k in range(len(parents)) if total[k] > 0 and skin[on, k].sum() > 0.2 * total[k]]
    for j in {j for k in reach for j in way(k)} - head - walks - set(neck):
        to[j] = min(neck, key=lambda n: np.linalg.norm(joints[n] - joints[j]), default=first)
    joints, parents, skin, feet, sockets = merge(to, joints, parents, skin, feet, sockets)
    last = int((to[:first] == np.arange(first)).sum())
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    rim = e[on[e[:, 0]] != on[e[:, 1]]]
    turns = np.average(v[rim].mean(1), 0, np.linalg.norm(v[rim[:, 0]] - v[rim[:, 1]], axis=1))
    share = step(0.5 + (far(v, f, ~on) - far(v, f, on)) / (2 * GRIP * np.ptp(v, 0).max()))
    share = on_one_side(v, f, part, share)[:, None]
    if not leads:
        joints = joints.copy()
        joints[last] = turns
        skin = skin * (1 - share)
        skin[:, last] += share[:, 0]
        return joints, parents, skin, feet, sockets, last
    return np.r_[joints, [turns]], np.r_[parents, last], np.c_[skin * (1 - share), share], feet, sockets, len(joints)

def merge(to, joints, parents, skin, feet, sockets):
    """The skeleton with each joint made one with another, or with itself. to: which one, the first of them on the way from the root."""
    keep = np.flatnonzero(to == np.arange(len(to)))
    new = np.full(len(to), -1)
    new[keep] = np.arange(len(keep))
    new = new[to]
    merged = np.zeros((len(skin), len(keep)))
    np.add.at(merged.T, new, skin.T)
    par = np.array([new[parents[k]] if parents[k] >= 0 else -1 for k in keep])
    left = set(keep)
    return joints[keep], par, merged, [int(new[k]) for k in feet if k in left], [(int(new[a]), int(new[b])) for a, b in sockets if a in left and b in left]

def carry(v, joints, parents, skin, feet, sockets, part):
    """What carries a big hard part on flesh that lies on the ground, as a snail does its shell, hangs on one joint with it. Returns that skeleton,
    that joint and the part, or None when nothing is carried like that."""
    shell = np.bincount(part[part >= 0]).argmax()
    on, big, z = skin[part == shell].sum(0).argmax(), np.ptp(v, 0).max(), v[:, 2]
    lies = (part < 0) & (z < z.min() + 0.03 * big)
    lo, hi = v[part == shell, :2].min(0), v[part == shell, :2].max(0)
    under = lies & (v[:, :2] > lo).all(1) & (v[:, :2] < hi).all(1)
    if not under.any() or under.sum() < lies.sum() / 3 or np.ptp(v[under], 0).max() < 0.4 * big:
        return None
    way = lambda k: [k] + (way(parents[k]) if parents[k] >= 0 else [])
    home, one = way(on), {on}
    for k in np.unique(skin[under].argmax(1)):
        path = way(k)
        meet = next(j for j in path if j in home)
        one |= set(path[:path.index(meet) + 1]) | set(home[:home.index(meet) + 1])
    first, to = min(one, key=lambda k: len(way(k))), np.arange(len(parents))
    to[list(one)] = first
    return *merge(to, joints, parents, skin, feet, sockets), int((to[:first] == np.arange(first)).sum()), int(shell)

def on_one_side(v, f, part, jaw):
    """The share of each point of the skin in the jaw, with no hard part cut in two: most of it says where all of it goes."""
    jaw, flesh = jaw.copy(), part < 0
    for i in np.unique(part[part >= 0]):
        on = part == i
        goes = float(jaw[on].mean() > 0.5)
        near = 1 - step(far(v, f, on) / (GRIP * np.ptp(v, 0).max()))
        jaw[on] = goes
        jaw[flesh] += (near * (goes - jaw))[flesh]
    return jaw

def faces(v, f, on):
    """The way the triangles between these points face, and their areas."""
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])[on[f].all(1)]
    area = np.linalg.norm(n, axis=1)
    return n[area > 0] / area[area > 0, None], area[area > 0]

def hinge_axis(v, f, sides):
    """The level line that a lid turns about: the walls of both parts lie along it or stand across it, and it runs across the way the creature faces, -y."""
    n, area = (np.concatenate(x) for x in zip(*(faces(v, f, on) for on in sides)))
    yaw, tilt = (x.ravel() for x in np.meshgrid(np.radians(np.arange(0, 180, 2)), np.radians(np.arange(-16, 17, 2))))
    ways = np.c_[np.cos(yaw) * np.cos(tilt), np.sin(yaw) * np.cos(tilt), np.sin(tilt)]
    along = (ways @ n.T) ** 2
    return ways[((along * (1 - along)) @ area / area.sum() + 0.2 * ways[:, 1] ** 2).argmin()]

def around(p, out, rise):
    """How many degrees up from straight ahead each point is, and for a lid that reaches down behind its hinge more than 180."""
    return (np.degrees(np.arctan2(p @ rise, p @ out)) + 135) % 360 - 135

def hinge_at(seam, top, box, axis):
    """Where of all places at which a lid touches what is under it the two part best, when it turns there, and the ways out from there and up. Patches that
    were given to the wrong one of them touch the other too, but elsewhere."""
    both, lid = np.concatenate([top, box]), np.arange(len(top) + len(box)) < len(top)
    ahead = unit(np.array([0, -1.0, 0]) + axis[1] * axis)
    rise = np.cross(axis, ahead)
    rise = rise * np.sign(rise @ (top.mean(0) - box.mean(0)))
    def parted(at, out):
        order = lid[np.argsort(around(both - at, out, rise))]
        # all up to some angle is the lower one, all above it the lid, which more likely opens ahead and has its hinge at its end
        back = (both @ out).max() - at @ out
        return ((~order).cumsum() + order[::-1].cumsum()[::-1]).max() / len(both) + 0.05 * back / np.ptp(both @ out) + 0.15 * (out is ahead)
    places = seam[np.linspace(0, len(seam) - 1, 150).astype(int)]
    return *max(((at, out) for at in places for out in (ahead, -ahead)), key=lambda one: parted(*one)), rise

def sides(flat, v, f, on, axis):
    """Points all over the side walls of a part, as seen along the hinge. Teeth face every way, so they are left out."""
    f = f[on[f].all(1)]
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    area = np.linalg.norm(n, axis=1)
    wall = abs(n @ axis) > 0.9 * area
    dice = np.random.default_rng(0)
    pick = dice.choice(np.flatnonzero(wall), 4000, p=area[wall] / area[wall].sum())
    w = dice.dirichlet((1, 1, 1), len(pick))
    return (flat[f[pick]] * w[:, :, None]).sum(1)

def shuts(top, box, near):
    """How many degrees a lid can turn down before its side walls are in those of what it lies on."""
    walls = cKDTree(box)
    def inside(angle):
        c, s = np.cos(np.radians(-angle)), np.sin(np.radians(-angle))
        return (walls.query(top @ np.array([[c, s], [-s, c]]))[0] < near).mean()
    first = inside(0)
    return float(next((angle - 1 for angle in range(1, 91) if inside(angle) > first + 0.04), 0))

def grown_on(v, f, some, other):
    """Those of some points that hang together with others along the skin without leaving their own kind."""
    spot = np.unique(np.round(v, 5), axis=0, return_inverse=True)[1].ravel()
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    own = spot[e[some[e].all(1)]]
    island = connected_components(coo_matrix((np.ones(len(own)), own.T), (spot.max() + 1,) * 2), False)[1][spot]
    e = np.concatenate([e, e[:, ::-1]])
    return some & np.isin(island, island[e[some[e[:, 0]] & other[e[:, 1]], 0]])

def room(x, r, a, lid, share, near):
    """How many degrees a lid can turn down before something under it, like a long tooth, comes out of its roof. x, r, a: where each point is along the
    hinge, how far from it and at what angle."""
    cell = np.round(x / (3 * near)).astype(int) * 1000 + np.round(r / (3 * near)).astype(int)
    cells, cell = np.unique(cell, return_inverse=True)
    roof = np.full(len(cells), -np.inf)
    np.maximum.at(roof, cell[lid], a[lid])
    under = ~lid & (share < 0.9) & (a < 180) & (r > 5 * near) & np.isfinite(roof[cell])
    # what hangs on the lid by a share goes down with it by that much
    left = (roof[cell] - a - np.degrees(near / np.maximum(r, near)))[under] / (1 - share[under])
    return max(left.min(initial=np.inf), 0)

def behind(v, f, part, near):
    """Of which part the skin on the other side of the same wall is, for each point, and -1 where the wall is thicker than some length."""
    n = np.zeros_like(v)
    for k in range(3):
        np.add.at(n, f[:, k], np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]))
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
    # the closest skin that faces the other way: a tooth in front of a wall has its own far side there, not the wall
    at = cKDTree(np.c_[v, n * near]).query(np.c_[v, -n * near], k=12, distance_upper_bound=near)[1]
    far_side = ((v[np.minimum(at, len(v) - 1)] - v[:, None]) * n[:, None]).sum(2) < 0
    far_side &= at < len(v)
    first = at[np.arange(len(v)), far_side.argmax(1)]
    return np.where(far_side.any(1), part[np.minimum(first, len(v) - 1)], -1)

def lid(v, f, part, parts):
    """The part that swings open on another one: its share in each point of the skin, a point on its hinge, the axis about which it opens,
    how many degrees it was modelled open, and which part each point is of now. None if there is none."""
    # shortcut: one lid, until a creature comes with two
    i = next((i for i, p in enumerate(parts) if p.get('hingedOn') and (part == i).any()), None)
    if i is None:
        return None
    under = [p['name'] for p in parts].index(parts[i]['hingedOn'])
    top, box, big = v[part == i], v[part == under], np.ptp(v, 0).max()
    axis = hinge_axis(v, f, [part == i, part == under])
    gap = cKDTree(box).query(top)[0]
    # as seen along the hinge: how far out and how high up each point is
    hinge, out, rise = hinge_at(top[gap <= max(0.02 * big, np.quantile(gap, 0.01))], top, box, axis)
    axis = np.cross(out, rise)
    def polar(p):
        return np.hypot((p - hinge) @ out, (p - hinge) @ rise), around(p - hinge, out, rise)
    # the lower one may carry legs or handles that stand out from its sides, the lid hardly does
    ends = np.quantile((top - hinge) @ axis, (0.005, 0.995))
    def walls(p):
        x = (p - hinge) @ axis
        return np.minimum(abs(x - ends[0]), abs(x - ends[1])) < 0.06 * np.ptp(ends)
    # at how many degrees the side walls of the lower one end, where no teeth stick out
    r, a = polar(box[walls(box) & ((box - hinge) @ out > 0)])
    rows = [a[(r > s * r.max()) & (r <= (s + 0.1) * r.max())] for s in (0.4, 0.5, 0.6, 0.7)]
    below = np.median([np.percentile(row, 97) for row in rows if len(row) > 3])
    flat = np.c_[(v - hinge) @ out, (v - hinge) @ rise]
    opened = shuts(*(sides(flat, v, f, part == k, axis) for k in (i, under)), 0.01 * big)
    over = below + opened
    # a patch may reach across the gap beside the hinge, but a long tooth that hangs below it is still the lid's
    (r, a), middle, both = polar(v), (over + below) / 2, np.isin(part, [i, under])
    part = part.copy()
    part[grown_on(v, f, both & (part == i) & (a < middle) & (r > 0.03 * big), part == under)] = under
    # no teeth there, which may well reach across
    edge = (v - hinge) @ out < 0.2 * np.ptp((box - hinge) @ out)
    edge[both] |= walls(v[both])
    part[edge & (part == under) & (a > middle) & (a < 180) & (r > 0.03 * big)] = i
    # the lining of the lid goes with its outside, whatever it was taken for
    part[(part != i) & (behind(v, f, part, 0.08 * big) == i) & (a > middle) & (a < 180)] = i
    low, high = far(v, f, part == under), far(v, f, part == i)
    share = step((low / np.maximum(low + high, 1e-9) - 0.25) / 0.6)
    share = np.where(part == i, 1, np.where(part >= 0, 0, share))
    opened = min(opened, room((v - hinge) @ axis, r, a, part == i, share, 0.02 * big))
    return dict(hinge=hinge, axis=axis, lid=share, open=opened, part=part)
