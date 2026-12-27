"""The mouth of an animal that was modelled with it open: which skin belongs to the lower jaw, and how it shuts."""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fit import pieces
from weights import step

def gap(v, f, head):
    """The air between the jaws seen from the side: for each place along the mouth (y) its lowest and highest point (z)."""
    nose = v[:, 1].min()
    L = head[1] - nose
    front = v[v[:, 1] < head[1]]
    skin = BVHTree.FromPolygons(v.tolist(), f.tolist())
    cell = 0.0125 * L
    ys, zs = np.arange(nose, head[1] + 0.1 * L, cell), np.arange(max(front[:, 2].min(), head[2] - 1.5 * L), front[:, 2].max(), cell)
    far = np.ptp(v[:, 0]) + 1
    air = np.array([[skin.ray_cast(Vector((v[:, 0].min() - 0.5, y, z)), Vector((1, 0, 0)), 2 * far)[0] is None for z in zs] for y in ys])
    # holes that have flesh above and below, each followed from place to place
    holes = []
    for i, column in enumerate(air):
        flesh = np.flatnonzero(~column)
        inside = np.flatnonzero(column[flesh[0]:flesh[-1]]) + flesh[0] if len(flesh) else np.zeros(0, int)
        for run in np.split(inside, np.flatnonzero(np.diff(inside) > 1) + 1):
            if len(run) < 2:
                continue
            same = [h for h in holes if any(k == i - 1 and a <= run[-1] and b >= run[0] for k, a, b in h)]
            holes = [h for h in holes if h not in same] + [sum(same, []) + [(i, run[0], run[-1])]]
    holes = [h for h in holes if ys[min(h)[0]] < nose + 0.5 * L]
    if not holes:
        return np.zeros((0, 3)), L
    area = lambda h: sum(b - a + 1 for _, a, b in h)
    places = lambda h: {k for k, _, _ in h}
    mouth = max(holes, key=area)
    # a tongue leaves air above and below it
    cells = sum((h for h in holes if len(places(h) & places(mouth)) > 0.4 * len(places(mouth))), [])
    return np.array([(ys[i], zs[min(a for k, a, _ in cells if k == i)], zs[max(b for k, _, b in cells if k == i)] + cell) for i in sorted(places(mouth))]), L

def jaws(v, f, head):
    """hinge, jaw share per vertex and the skin with the mouth shut. None if it is not open."""
    hole, L = gap(v, f, head)
    if len(hole) < 12:
        return None
    y, low, high = hole.T
    # between the teeth one sees down to the lips
    near = [abs(y - at) < 0.08 * np.ptp(y) for at in y]
    low, high = np.array([low[k].min() for k in near]), np.array([high[k].max() for k in near])
    # both lips as straight lines that meet at the hinge
    k = slice(len(y) // 5, None)
    a, b = np.polyfit(y[k], low[k], 1), np.polyfit(y[k], high[k], 1)
    long = np.ptp(y)
    if a[0] - b[0] < 0.17:
        return None
    at = np.clip((b[1] - a[1]) / (a[0] - b[0]), y[-1], y[-1] + 0.4 * long)
    hinge = np.array([0, at, (np.polyval(a, at) + np.polyval(b, at)) / 2])
    # from the front, 0 is halfway between the jaws and down is positive
    under, over = np.arctan([a[0], b[0]])
    middle = (under + over) / 2
    way, down = np.array([-np.cos(middle), -np.sin(middle)]), np.array([np.sin(middle), -np.cos(middle)])
    ahead, below = (v[:, 1:] - hinge[1:]) @ way, (v[:, 1:] - hinge[1:]) @ down
    angle = np.degrees(np.arctan2(below, ahead))
    jaw = (angle > 0) * step((165 - angle) / 75) * step(1 + ahead / (0.6 * long))
    # what hangs further down than a chin is the neck, or an arm
    drop = np.tan((under - over) / 2)
    chin = below[(angle > 0) & (ahead > 0.2 * long) & (ahead < 0.4 * long) & (below < (1 + drop) * long)]
    deep = 2.2 * (np.percentile(chin, 98) - 0.3 * long * drop) + 0.1 * long
    jaw *= np.where(ahead > 0.2 * long, below < (1.2 + drop) * long, step((deep - below) / (0.5 * deep)))
    # a long tooth reaches over the middle, but goes with the jaw it grows on
    _, spot = np.unique(v.round(5), axis=0, return_inverse=True)
    spot = spot.ravel()
    e = np.unique(np.sort(spot[np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])], 1), axis=0)
    open_ = np.degrees(under - over) / 2
    side = np.zeros(spot.max() + 1)
    sure = (ahead <= 0.12 * long) | (abs(angle) > 0.8 * open_)
    side[spot[sure]] = np.where(below[sure] > 0, 1, -1)
    fixed = side != 0
    while True:
        pull = np.zeros(len(side))
        np.add.at(pull, e[:, 0], side[e[:, 1]])
        np.add.at(pull, e[:, 1], side[e[:, 0]])
        new = np.where((side == 0), np.sign(pull), side)
        if (new == side).all():
            break
        side = new
    between = ~fixed[spot]
    jaw[between] = side[spot[between]] > 0
    # what floats, such as a loose tooth, goes with one jaw as a whole
    l = pieces(v, f)
    for piece in set(l.tolist()) - {np.bincount(l).argmax()}:
        i = np.unique(f[l == piece])
        if ahead[i].min() > 0:
            jaw[i] = jaw[i].mean() > 0.5
    # a tongue that floats halfway between the jaws follows the lower one halfway, or it would come out at the top
    afloat = between & (ahead > 0.12 * long)
    tongue = np.zeros(len(v), bool)
    g = f[afloat[f].all(1)]
    parts = pieces(v, g) if len(g) else np.zeros(0, int)
    for part in set(parts.tolist()):
        i = np.unique(g[parts == part])
        if np.ptp(ahead[i]) > 0.35 * long and abs(v[i, 0]).min() < 0.05 * long:
            tongue[i] = True
    if tongue.any():
        share = np.clip(0.5 + angle[tongue].mean() / (2 * open_), 0.3, 1)
        jaw[tongue] = share * step(0.3 + ahead[tongue] / (0.4 * long))
    # turned up, the lower jaw may reach past the upper lip, which is where the snout is as low as the mouth
    # one that gapes wider than skin can fold stays a little open
    up = turned(v, jaw, hinge, min(2 * open_, 60))
    lip = lambda k: up[k & (abs((up[:, 1:] - hinge[1:]) @ [np.sin(over), -np.cos(over)]) < 0.08 * long), 1].min()
    back = np.clip(lip(jaw < 0.01) - lip(jaw > 0.99) + 0.03 * long, 0, 0.25 * long)
    print('mouth open', round(2 * open_, 1), 'deg, long', round(long / L, 2), 'pulled back', round(back / long, 2), 'hinge', hinge.round(3))
    shut = up + jaw[:, None] * [0, back, 0]
    if tongue.any():
        # and stays behind the lips
        out = shut[jaw > 0.99, 1].min() + 0.15 * long - shut[tongue, 1].min()
        shut[tongue, 1] += max(out, 0) * step(ahead[tongue] / long)
    return dict(hinge=hinge, jaw=jaw, shut=shut)

def turned(v, jaw, hinge, degrees):
    """The skin with the lower jaw turned up."""
    a = -np.radians(degrees)
    q = v - hinge
    r = np.stack([q[:, 0], np.cos(a) * q[:, 1] - np.sin(a) * q[:, 2], np.sin(a) * q[:, 1] + np.cos(a) * q[:, 2]], 1) + hinge
    return v + jaw[:, None] * (r - v)
