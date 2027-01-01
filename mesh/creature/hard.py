"""The parts of a creature that can't bend, such as a shell or a chest with its lid: each hangs on one joint alone, so it keeps its
shape whatever the rest does."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from weights import step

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

def stiffen(v, f, joints, parents, skin, feet, sockets, part, parts):
    """Gives each hard part one joint: the first of those that lie in it, which stands for all of them. What hinges on another part goes with that one here."""
    parents, skin = parents.copy(), skin.copy()
    names = [p['name'] for p in parts]
    base = [names.index(p['hingedOn']) if p.get('hingedOn') else i for i, p in enumerate(parts)]
    whole = np.where(part >= 0, np.array(base)[part], -1)
    depth = [0] * len(parents)
    for k in range(len(parents)):
        j = k
        while parents[j] >= 0:
            j, depth[k] = parents[j], depth[k] + 1
    held = {i: skin[whole == i].sum(0) for i in np.unique(whole[whole >= 0])}
    total, to = np.maximum(skin.sum(0), 1e-9), np.arange(len(parents))
    owner = np.array([max(held, key=lambda i: held[i][k]) for k in range(len(parents))])
    firsts = []
    for i, much in held.items():
        inside = np.flatnonzero((owner == i) & (much / total > 0.5))
        inside = inside if len(inside) else np.array([much.argmax()])
        first = min(inside, key=lambda k: (depth[k], -much[k]))
        to[inside] = first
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
    empty = (carried < 1) & np.isin(to[parents], firsts) & (parents >= 0)
    to = np.where(empty[to], to[parents[to]], to)
    return merge(to, joints, parents, skin, feet, sockets)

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

def lid(v, f, part, parts):
    """The part that swings open on another one: its share in each point of the skin, a point on its hinge, the axis about which it opens,
    how many degrees it was modelled open, and which part each point is of now. None if there is none."""
    # shortcut: one lid, until a creature comes with two
    i = next((i for i, p in enumerate(parts) if p.get('hingedOn') and (part == i).any()), None)
    if i is None:
        return None
    under = [p['name'] for p in parts].index(parts[i]['hingedOn'])
    top, box, big = v[part == i], v[part == under], np.ptp(v, 0).max()
    gap = cKDTree(box).query(top)[0]
    seam = top[gap <= max(0.02 * big, np.quantile(gap, 0.01))]
    # where it was modelled closed the whole rim touches, and the hinge is at the back
    seam = seam[seam[:, 1] > seam[:, 1].max() - 0.12 * np.ptp(top[:, 1])]
    hinge = np.median(seam, 0)
    axis = np.linalg.svd(seam - seam.mean(0), full_matrices=False)[2][0]
    axis = axis if abs(axis[2]) < 0.5 else np.array([1.0, 0, 0])
    ahead = top.mean(0) - hinge
    ahead -= ahead @ axis * axis
    # as seen along the hinge: how far out and how high up each point is, from the middle of the lower part
    out = (top.mean(0) + box.mean(0)) / 2 - hinge
    out[2] = 0
    out -= out @ axis * axis
    out /= np.linalg.norm(out)
    rise = np.cross(axis, out)
    axis, rise = (axis, rise) if rise @ ahead > rise @ (box.mean(0) - hinge) else (-axis, -rise)
    polar = lambda p: (np.hypot((p - hinge) @ out, (p - hinge) @ rise), np.degrees(np.arctan2((p - hinge) @ rise, (p - hinge) @ out)))
    def walls(p):
        x = (p - hinge) @ axis
        return np.minimum(x - x.min(), x.max() - x) < 0.06 * np.ptp(x)
    def rim(p, low):
        """At how many degrees its side walls end, where no teeth stick out."""
        r, a = polar(p[walls(p)])
        rows = [a[(r > s * r.max()) & (r <= (s + 0.1) * r.max())] for s in (0.4, 0.5, 0.6, 0.7)]
        return np.median([np.percentile(row, 3 if low else 97) for row in rows if len(row) > 3])
    over, below = rim(top, True), rim(box, False)
    opened = float(np.clip(over - below, 0, 90))
    # a patch may reach across the gap beside the hinge
    (r, a), middle, both = polar(v), (over + below) / 2, np.isin(part, [i, under])
    part = part.copy()
    part[both & (part == i) & (a < middle) & (r > 0.03 * big)] = under
    # no teeth there, which may well reach across
    edge = (v - hinge) @ out < 0.2 * np.ptp((box - hinge) @ out)
    edge[both] |= walls(v[both])
    part[edge & (part == under) & (a > middle) & (r > 0.03 * big)] = i
    a, b = far(v, f, part == under), far(v, f, part == i)
    share = step((a / np.maximum(a + b, 1e-9) - 0.25) / 0.6)
    return dict(hinge=hinge, axis=axis, lid=np.where(part == i, 1, np.where(part >= 0, 0, share)), open=opened, part=part)
