"""The mouth of an animal that was modelled with it open: which skin belongs to the lower jaw, and how it shuts."""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fit import pieces
from weights import step

def long_enough(lip, L):
    """Whether a hole can be a mouth, by its lower lip (y, z) at each place. A jaw that hangs far down is short from the side, so what counts is how long the lip is."""
    lip = np.array(lip)
    seen = lip[np.isfinite(lip[:, 1])]
    return len(lip) >= 12 or len(seen) > 4 and np.hypot(*np.ptp(seen, 0)) > 0.14 * L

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
    # holes that have flesh above and below
    runs = []
    for column in air:
        flesh = np.flatnonzero(~column)
        inside = np.flatnonzero(column[flesh[0]:flesh[-1]]) + flesh[0] if len(flesh) else np.zeros(0, int)
        runs.append([(run[0], run[-1]) for run in np.split(inside, np.flatnonzero(np.diff(inside) > 1) + 1) if len(run) > 1])
    touch = lambda a, b: a[0] <= b[1] and a[1] >= b[0]
    def followed(divided):
        """Each hole from place to place. Divided, a new one begins on either side of what parts it in two, and what lies in front of that is left out."""
        holes = []
        for i, column in enumerate(runs):
            for run in column:
                before = [r for r in (runs[i - 1] if i else []) if touch(r, run) and not (divided and sum(touch(r, other) for other in column) > 1)]
                same = [h for h in holes if any((i - 1, *r) in h for r in before)]
                holes = [h for h in holes if h not in same] + [sum(same, []) + [(i, *run)]]
        parted = {(i, *run) for i, column in enumerate(runs[:-1]) for run in column if sum(touch(run, other) for other in runs[i + 1]) > 1}
        return [h for h in holes if not (divided and parted & set(h))]
    # what is far taller than it is long lies below a horn, and what has no thin jaw below it lies between the chin and the chest
    def thick(h):
        front = sorted(h)[:max(len(h) // 3, 1)]
        return np.median([a - 1 - max(np.flatnonzero(air[i, :a]), default=-1) for i, a, _ in front]) * cell
    def mouths(gaps, furthest):
        return [h for h in gaps if thick(h) < 0.28 * L and ys[min(h)[0]] < nose + furthest * L and max(b - a for _, a, b in h) * cell < max(0.9 * L, 1.25 * len({k for k, _, _ in h}) * cell)]
    gaps = followed(False)
    holes = mouths(gaps, 0.6)
    # a chest that stands out below the chin makes one hole of the mouth and the throat, up to where the jaw parts them
    if not any(long_enough([(ys[i], zs[min(a for k, a, _ in h if k == i)]) for i in {k for k, _, _ in h}], L) for h in holes):
        gaps = followed(True)
        # the throat begins further back
        holes = mouths(gaps, 0.45)
    if not holes:
        return np.zeros((0, 3)), L
    area = lambda h: sum(b - a + 1 for _, a, b in h)
    def wide(y, z):
        left, right = (skin.ray_cast(Vector((k * far, y, z)), Vector((-k, 0, 0)))[0] for k in (-1, 1))
        return right[0] - left[0] if left and right else 0
    def jaw_between(high, low):
        # a tongue is thinner than a jaw, or much narrower than the snout above it, but not as thick as a jaw with the throat below
        flesh = [(a - b - 1, wide(ys[i], zs[(a + b) // 2]), wide(ys[i], zs[min(top + 3, len(zs) - 1)])) for i, a, top in high for k, _, b in low if i == k and b < a]
        if not flesh:
            return False
        thick, own, snout = np.median(flesh, 0)
        return thick * cell > 0.15 * L and own > 0.5 * snout or thick * cell > 0.5 * L
    mouth = max(holes, key=area)
    # through a whole jaw below the mouth there may be a larger gap, down to the chest
    for h in holes:
        if area(h) > 0.25 * area(mouth) and jaw_between(h, mouth):
            mouth = h
    places = {i for i, _, _ in mouth}
    # a tongue leaves air above and below it, sometimes only below its tip
    around = [h for h in gaps if len({i for i, _, _ in h} & places) > 0.25 * len(places) and not jaw_between(h, mouth) and not jaw_between(mouth, h)]
    # it may reach further than the jaw, whose lip is below the lowest
    beside = {i: min(a for k, a, _ in mouth if k == i) for i in places}
    under = min(around, key=lambda h: np.median([a - beside[i] for i, a, _ in h if i in beside]))
    tip = min(under)[0]
    places, cells = {i for i in places if i >= tip}, sum(around, [])
    # behind that gap one only sees down to the tongue
    lip = {i for i, _, _ in under} if under is not mouth else places
    return np.array([(ys[i], zs[min(a for k, a, _ in cells if k == i)] if i in lip else np.nan, zs[max(b for k, _, b in cells if k == i)] + cell) for i in sorted(places)]), L

def jaws(v, f, head):
    """hinge, jaw share per vertex and the skin with the mouth shut. None if it is not open."""
    hole, L = gap(v, f, head)
    if not len(hole) or not long_enough(hole[:, :2], L):
        return None
    y, low, high = hole.T
    # between the teeth one sees down to the lips
    near = [abs(y - at) < 0.08 * np.ptp(y) for at in y]
    seen = np.isfinite(low)
    low, high = np.array([np.nanmin(low[k]) if seen[k].any() else np.nan for k in near]), np.array([high[k].max() for k in near])
    # both lips as straight lines that meet at the hinge
    k = slice(len(y) // 5, None)
    at = np.isfinite(low[k])
    a, b = np.polyfit(y[k][at], low[k][at], 1), np.polyfit(y[k], high[k], 1)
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
    # fur beside the mouth can hide most of it
    long = max(long, 0.85 * np.percentile(ahead[(angle > 0) & (angle < np.degrees(under - over)) & (ahead < 4 * long)], 98))
    jaw = (angle > 0) * step((165 - angle) / 75) * step(1 + ahead / (0.6 * long))
    drop = np.tan((under - over) / 2)
    # a mane or a ruff beside it stays where it is
    snout = v[(angle < 0) & (ahead > 0.4 * long) & (ahead < long) & (below > -max(0.6, 1.2 * drop) * long)]
    # a head can be held to one side
    if len(snout) < 40:
        return None
    slices = [snout[abs(snout[:, 1] - y) < 0.05 * long] for y in np.linspace(*np.percentile(snout[:, 1], [5, 95]), 8)]
    if sum(len(x) > 5 for x in slices) < 2:
        return None
    turn = np.polyfit(*np.array([(x[:, 1].mean(), (x[:, 0].min() + x[:, 0].max()) / 2) for x in slices if len(x) > 5]).T, 1)
    wide = np.percentile(abs(snout[:, 0] - np.polyval(turn, snout[:, 1])), 98)
    # and its lower jaw can be modelled askew
    skew = askew(v, f, hinge, way, down, long, drop, wide, turn) * np.maximum(ahead, 0)
    straight = v - np.where(angle > 0, skew, 0)[:, None] * [1, 0, 0]
    aside = straight[:, 0] - np.polyval(turn, v[:, 1])
    jaw *= step((2.2 * wide - abs(aside)) / (0.8 * wide))
    # what hangs further down than a chin is the neck, or an arm
    at, low = underside(straight, f, hinge, way, down, long, drop, wide, turn)
    if not (at < 0.6 * long).any():
        return None
    under_it = np.interp(ahead, at, low) + drop * np.maximum(ahead - at[-1], 0) + (0.15 + 0.3 * drop) * long
    deep = 2.2 * np.median((low - at * drop)[at < 0.6 * long]) + 0.1 * long
    chin = step((under_it - below) / (0.1 * long))
    # but a beard hangs from it, and ends in the air
    under_chin = f[((ahead > 0.35 * long) & (angle > 0))[f].all(1) & (chin[f] < 1).any(1)]
    part = pieces(v, under_chin) if len(under_chin) else np.zeros(0, int)
    beard = np.zeros(len(v), bool)
    for k in set(part.tolist()):
        i = np.unique(under_chin[part == k])
        beard[i] = chin[i].max() > 0 and below[i].max() < 2 * long
    chin[beard] = np.maximum(chin[beard], step((ahead[beard] / long - 0.35) / 0.15))
    jaw *= np.where(ahead > 0.2 * long, chin, step((deep - below) / (0.5 * deep)))
    # a chest or a collar right below the chin is not part of it: a piece of skin that lies lower than the chin as a whole, or a small one that mostly does
    hanging = below > np.interp(ahead, at, low)
    within = f[(jaw > 0)[f].all(1)]
    part = pieces(v, within) if len(within) else np.zeros(0, int)
    whole = np.unique(within)
    collar = np.zeros(len(v), bool)
    for k in set(part.tolist()):
        i = np.unique(within[part == k])
        if hanging[i].all() or hanging[i].mean() > 0.5 and len(i) < 0.1 * len(whole):
            collar[i] = True
    # a long tooth reaches over the middle, but goes with the jaw it grows on
    _, spot = np.unique(v.round(5), axis=0, return_inverse=True)
    spot = spot.ravel()
    if collar.any():
        # with the single points along its rim, which touch no other part of the jaw
        main = np.setdiff1d(whole, np.flatnonzero(collar))
        collar |= ~np.isin(spot, spot[f[np.isin(spot, spot[main])[f].any(1)]])
    jaw[collar] = 0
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
        # the hook at the tip of a beak is not one
        if ahead[i].min() < 0.6 * long and np.ptp(ahead[i]) > 0.35 * long and abs(aside[i]).min() < 0.05 * long:
            tongue[i] = True
    if tongue.any():
        share = np.clip(0.5 + angle[tongue].mean() / (2 * open_), 0.3, 1)
        jaw[tongue] = share * step(0.3 + ahead[tongue] / (0.4 * long))
    inside = tucked(straight, f, jaw, hinge, way, down, long, wide, turn)
    v, straight = v + inside, straight + inside
    ahead = (v[:, 1:] - hinge[1:]) @ way
    # turned up, the lower jaw may reach past the upper lip, which is where the snout is as low as the mouth
    # one that gapes wider than skin can fold stays a little open
    # teeth can hide much of a small opening, and little of a wide one
    gape = 2 * open_
    # and the upper teeth have to stay inside the lower jaw
    teeth = (jaw < 0.01) & (angle < open_) & (ahead > 0.3 * long) & (ahead < at[-1]) & (abs(aside) < wide)
    room = np.degrees(np.arctan2(np.interp(ahead[teeth], at, low), ahead[teeth])) - angle[teeth]
    most = np.nanpercentile(np.append(room, 90), 1) - 3
    shut_by = np.clip(min(lips(straight, f, jaw, hinge, way, down, long, wide, turn), most), gape, gape + 15 * step((45 - gape) / 25))
    up = turned(v, jaw, hinge, min(shut_by, 60))
    upper, lower = (up[k & (abs((up[:, 1:] - hinge[1:]) @ [np.sin(over), -np.cos(over)]) < 0.08 * long), 1] for k in (jaw < 0.01, jaw > 0.99))
    back = np.clip(upper.min() - lower.min() + 0.03 * long, 0, 0.25 * long) if len(upper) and len(lower) else 0
    print('mouth open', round(2 * open_, 1), 'deg, lips', round(shut_by, 1), 'deg, long', round(long / L, 2), 'pulled back', round(back / long, 2), 'hinge', hinge.round(3))
    shut = up + jaw[:, None] * np.stack([-skew, np.full(len(v), back), np.zeros(len(v))], 1)
    shut += meet(shut, f, jaw, hinge, long, wide, turn)
    if tongue.any():
        # and stays behind the lips
        out = shut[jaw > 0.99, 1].min() + 0.15 * long - shut[tongue, 1].min()
        shut[tongue, 1] += max(out, 0) * step(ahead[tongue] / long)
    return dict(hinge=hinge, jaw=jaw, shut=shut, open=2 * open_)

def askew(v, f, hinge, way, down, long, drop, wide, turn):
    """How far the lower jaw goes to one side, as a share of the way to its tip."""
    skin, below = BVHTree.FromPolygons(v.tolist(), f.tolist()), Vector((0, *down))
    aside = np.linspace(-2.2, 2.2, 45) * wide
    slopes = []
    for at in np.linspace(0.6, 1, 13) * long:
        y, z = hinge[1:] + at * way
        hit = [skin.ray_cast(Vector((np.polyval(turn, y) + x, y, z)), below, (0.15 + 1.2 * drop) * long)[0] is not None for x in aside]
        runs = np.split(np.arange(45), np.flatnonzero(np.diff(hit)) + 1)
        jaw = max((run for run in runs if hit[run[0]]), key=len, default=None)
        if jaw is not None:
            slopes.append(aside[jaw].mean() / at)
    return np.median(slopes) if slopes else 0

def underside(v, f, hinge, way, down, long, drop, wide, turn):
    """How far down the lower jaw reaches, from its hinge to its tip."""
    skin, down = BVHTree.FromPolygons(v.tolist(), f.tolist()), Vector((0, *down))
    places, chins = [], []
    for at in np.linspace(0.2, 1, 30) * long:
        chin = 0
        for x in (-0.3 * wide, 0, 0.3 * wide):
            # down from between the jaws, through a tongue, to where the air below the chin begins
            y, z = hinge[1:] + at * way
            start = p = Vector((np.polyval(turn, y) + x, y, z))
            reach = (1 + drop) * long
            while (hit := skin.ray_cast(p, down, reach))[0]:
                p, reach = hit[0] + down * (1e-4 * long), 2 * long
                if hit[1].dot(down) > 0 and (p - start).dot(down) > at * drop:
                    chin, reach = max(chin, (p - start).dot(down)), 0.18 * long
        if chin:
            places.append(at)
            chins.append(chin)
    return np.array(places), np.array(chins)

def tucked(v, f, jaw, hinge, way, down, long, wide, turn):
    """How to move a tongue that hangs over the lower lip, so that it ends behind it. Seen from the front there is a step from its tip down to the chin."""
    skin = BVHTree.FromPolygons(v.tolist(), f[(jaw > 0.5)[f].all(1)].tolist())
    ahead, below = (v[:, 1:] - hinge[1:]) @ way, (v[:, 1:] - hinge[1:]) @ down
    # along the top of the lower jaw
    places = np.linspace(0.5, 1, 11) * long
    top = np.array([below[(jaw > 0.99) & (abs(ahead - at) < 0.04 * long)].min(initial=np.inf) for at in places])
    seen = np.isfinite(top)
    if seen.sum() < 5:
        return np.zeros_like(v)
    tilt = np.arctan(np.polyfit(places[seen], top[seen], 1)[0])
    way, down = np.cos(tilt) * way + np.sin(tilt) * down, np.cos(tilt) * down - np.sin(tilt) * way
    ahead, below = (v[:, 1:] - hinge[1:]) @ way, (v[:, 1:] - hinge[1:]) @ down
    cell = 0.015 * long
    heights = np.arange(-0.4 * long, long, cell)
    steps = []
    for x in np.linspace(-0.4, 0.4, 9) * wide:
        reach = []
        for at in heights:
            y, z = hinge[1:] + 2 * long * way + at * down
            hit = skin.ray_cast(Vector((np.polyval(turn, hinge[1] + long * way[0]) + x, y, z)), Vector((0, *-way)), 1.7 * long)[3]
            reach.append(0 if hit is None else 2 * long - hit)
        reach = np.array(reach)
        tip = reach.argmax()
        best = (0, 0, 0, 0, 0)
        for k in range(tip + 1, min(tip + 14, len(reach) - 3)):
            chin, lip = reach[k:].max(), reach[k:k + 10]
            # a beard may stand out as far again, below a lip that does not fall back
            if np.ptp(lip) < 0.06 * long:
                chin = lip.max()
            # it is blunt, unlike a beak or a tooth
            if (reach[k:] > chin - 0.08 * long).sum() * cell > 0.07 * long:
                best = max(best, (reach[k - 1] - chin, reach[tip], chin, heights[tip], heights[k]))
        steps.append(best)
    # a round chin falls back slowly, and a whole jaw is no tongue
    steps = [(tip, chin, under) for _, tip, chin, over, under in steps if max(0.04 * long, 0.75 * (under - over)) < tip - chin < 0.35 * long]
    if len(steps) < 5:
        return np.zeros_like(v)
    tip, chin, under = np.median(steps, 0)
    print('tongue over the lip', round((tip - chin) / long, 2))
    start = chin - 0.15 * long
    back = np.clip(ahead - start, 0, None) * (1 - 0.12 * long / (tip - start))
    return (back * step((under - below) / (0.05 * long) + 1) * (jaw > 0.5))[:, None] * [0, *-way]

def lips(v, f, jaw, hinge, way, down, long, wide, turn):
    """How many degrees the lips are apart. Teeth stand behind them, so there the head is narrower than a little further from the mouth."""
    sides = [BVHTree.FromPolygons(v.tolist(), f[part[f].all(1)].tolist()) for part in (jaw < 0.01, jaw > 0.99)]
    degrees = np.arange(0, 60)
    apart = []
    for at in np.linspace(0.4, 0.95, 24) * long:
        edges = []
        for skin, sign in zip(sides, (-1, 1)):
            reach = []
            for a in np.radians(sign * degrees):
                y, z = hinge[1:] + at * (np.cos(a) * way + np.sin(a) * down)
                hits = [skin.ray_cast(Vector((np.polyval(turn, y) + k * 3 * wide, y, z)), Vector((-k, 0, 0)), 3 * wide)[0] for k in (-1, 1)]
                reach.append(np.mean([abs(h[0] - np.polyval(turn, y)) for h in hits]) if all(hits) else 0)
            reach = np.array(reach)
            further = np.minimum(degrees + round(np.degrees(0.12 * long / at)), degrees[-1])
            lip = np.flatnonzero((reach > 0) & (reach > 0.85 * reach[further]) & (reach[further] > 0))
            edges.append(lip[0] if len(lip) else np.nan)
        apart.append(sum(edges))
    return np.nanpercentile(apart, 35) if np.isfinite(apart).sum() > 5 else 0

def meet(v, f, jaw, hinge, long, wide, turn):
    """How far the lower lip still has to rise to meet the upper one. An arched lip leaves a gap at the corner of the mouth."""
    sides = [BVHTree.FromPolygons(v.tolist(), f[part[f].all(1)].tolist()) for part in (jaw < 0.5, jaw > 0.5)]
    cell = 0.01 * long
    ahead, heights = np.linspace(-0.1, 1, 45) * long, hinge[2] + np.arange(-0.4 * long, 0.4 * long, cell)
    rise, edge = np.zeros((2, len(ahead))), np.full((2, len(ahead)), np.nan)
    for n, k in enumerate((-1, 1)):
        for i, at in enumerate(ahead):
            y = hinge[1] - at
            x = np.polyval(turn, y)
            reach = [np.array([k * (h[0] - x) if (h := skin.ray_cast(Vector((x + k * 3 * wide, y, z)), Vector((-k, 0, 0)), 3 * wide)[0]) else 0 for z in heights]) for skin in sides]
            # the lips stand further out than the teeth and the inside of the cheek
            out = 0.8 * min(r.max() for r in reach)
            upper, lower = (np.flatnonzero(r > max(out, 0.1 * wide)) for r in reach)
            if len(upper) and len(lower):
                rise[n, i], edge[n, i] = (upper[0] - lower[-1]) * cell, heights[lower[-1]]
    even = lambda c: np.convolve(np.pad(np.median(np.lib.stride_tricks.sliding_window_view(np.pad(c, 2, 'edge'), 5), 1), 2, 'edge'), np.ones(5) / 5, 'valid')
    at = hinge[1] - v[:, 1]
    right = step(0.5 + (v[:, 0] - np.polyval(turn, v[:, 1])) / wide)
    both = lambda c: (1 - right) * np.interp(at, ahead, c[0]) + right * np.interp(at, ahead, c[1])
    seen = [np.isfinite(e) for e in edge]
    if not all(s.any() for s in seen):
        return np.zeros_like(v)
    # at the tip the lips meet already
    rise = np.array([even(np.clip(r, 0, 0.16 * long)) for r in rise]) * step((1 - ahead / long) / 0.25)
    lip = both(np.array([even(np.interp(ahead, ahead[s], e[s])) for s, e in zip(seen, edge)]))
    # the chin stays where it is, and what stands above the lip inside the mouth would come out through the cheek
    deep = lip - v[:, 2]
    share = step(1 - deep / max(4 * rise.max(), 0.01 * long)) * step(1 + deep / (0.2 * long))
    print('lips rise', (rise.max(1) / long).round(2))
    return (jaw * share * both(rise))[:, None] * [0, 0, 1]

def turned(v, jaw, hinge, degrees):
    """The skin with the lower jaw turned up."""
    a = -np.radians(degrees)
    q = v - hinge
    r = np.stack([q[:, 0], np.cos(a) * q[:, 1] - np.sin(a) * q[:, 2], np.sin(a) * q[:, 1] + np.cos(a) * q[:, 2]], 1) + hinge
    return v + jaw[:, None] * (r - v)
