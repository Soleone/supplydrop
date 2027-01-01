"""The mouth of a creature of any shape that was modelled with it open: a pocket of air at its front with flesh above, below, behind and mostly
on both sides. What the floor of the pocket is part of is the lower jaw, and what its roof is part of the skull, cheeks between them half and half."""
from functools import cache
import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from skeleton import AROUND, points, seen
from weights import step

CELLS = 260

def flesh(v, f):
    """The cells of a fine grid that are skin or inside of it, the corner of the grid and the size of a cell."""
    cell = np.ptp(v, 0).max() / CELLS
    low = v.min(0) - 3 * cell
    p, n = points(v, f, 2500000)
    p = np.floor((p - low) / cell).astype(int)
    wall, normal = np.zeros(p.max(0) + 4, bool), np.zeros((3, *(p.max(0) + 4)), np.float32)
    wall[tuple(p.T)] = True
    for k in range(3):
        np.add.at(normal[k], tuple(p.T), n[:, k])
    normal /= np.maximum(np.linalg.norm(normal, axis=0), 1e-9)
    solid = wall | (seen(wall, normal)[0] >= 3)
    # a hollow that no air reaches is filled
    air, _ = ndimage.label(~solid)
    return air != air[0, 0, 0], low, cell

def pockets(solid, low, cell, head, snout, big, cheeks=True):
    """Cells that are shut in on all sides but the front, or without cheeks also open to the sides, for each place that may be the mouth, the likeliest first.
    head: the points of its head. snout: the foremost of them."""
    def beside(axis, way):
        w = np.moveaxis(solid, axis, 0)[::-way]
        return np.moveaxis(np.maximum.accumulate(w)[::-way], 0, axis)
    shut_in = ~solid & beside(1, 1) & beside(2, 1) & beside(2, -1)
    if cheeks:
        shut_in &= beside(0, 1) & beside(0, -1)
    part, n = ndimage.label(ndimage.binary_opening(shut_in, np.ones((2, 2, 2))))
    # one sees into it from the front, at least past the teeth, unlike into a hollow body
    clear = ~beside(1, -1)
    found = []
    for k, box in enumerate(ndimage.find_objects(part), 1):
        at = np.argwhere(part[box] == k) + [s.start for s in box]
        wide, deep, tall = np.ptp(at, 0) * cell
        mouth = low + (np.r_[at[:, 0].mean(), at[:, 1].min(), at[:, 2].mean()] + 0.5) * cell
        if (mouth < head.min(0) - 0.03 * big).any() or (mouth > head.max(0) + 0.03 * big).any():
            continue
        if min(wide, deep) < 0.02 * big or tall > 3 * deep or abs(mouth[0] - snout[0]) > 0.5 * wide + 0.03 * big:
            continue
        open_ = clear[tuple(at.T)].sum()
        good = (open_ + 0.01 * (len(at) - open_)) ** (1 / 3) * cell / (np.linalg.norm(mouth - snout) + 0.05 * big) ** 1.5
        found.append((good, k, at))
    return [at for _, _, at in sorted(found, reverse=True)]

def lips(solid, at):
    """For each place along the mouth from its back to its front the lowest and the highest cell of air, seen in its middle. A lip ends where the skin falls away."""
    x = int(np.median(at[:, 0]))
    half = max(int(0.3 * np.ptp(at[:, 0])), 1)
    y0 = int(np.median(at[:, 1]))
    here = at[at[:, 1] == y0]
    start = here[abs(here[:, 0] - x) <= half][:, 2] if (abs(here[:, 0] - x) <= half).any() else here[:, 2]
    columns = np.arange(x - half, x + half + 1)
    def run(y, z):
        """The air above and below this height, over the columns where there is any."""
        out = []
        for i in columns:
            if 0 <= y < solid.shape[1] and not solid[i, y, z]:
                line = np.flatnonzero(solid[i, y])
                under, over = line[line < z], line[line > z]
                out.append((under[-1] + 1 if len(under) else -999, over[0] - 1 if len(over) else 999))
        if len(out) <= len(columns) / 3:
            return None
        under, over = np.median(out, 0)
        return under if under >= 0 else np.nan, over if over < solid.shape[2] else np.nan
    def follow(way):
        y, z, rows, last = y0, int(np.median(start)), {}, None
        while (seen := run(y, z)) is not None:
            under, over = seen
            if last is None:
                if np.isnan(under) or np.isnan(over):
                    break
            else:
                # what lies far below a lip is the chest, and what lies far above it a hat
                jump = max(3, 0.25 * (last[1] - last[0]))
                under = under if last[0] - under < jump else np.nan
                over = over if over - last[1] < jump else np.nan
                if np.isnan(under) and np.isnan(over):
                    break
            rows[y] = under, over
            last = (last[0] if np.isnan(under) else under, last[1] if np.isnan(over) else over) if last is not None else (under, over)
            z = int(round(sum(last) / 2))
            y += way
        return rows
    rows = follow(1) | follow(-1)
    y = np.array(sorted(rows, reverse=True))
    return y, np.array([rows[k] for k in y], float).reshape(-1, 2)

def bite(solid, at):
    """Where a pocket opens like a mouth: hinge, places from its back to its lips with the lowest and highest air at each, and how many degrees it is open."""
    y, z = lips(solid, at)
    both = np.isfinite(z).all(1)
    if both.sum() < 6:
        return None
    y, z = y[both], z[both]
    x, half = np.median(at[:, 0]), max(0.3 * np.ptp(at[:, 0]), 1)
    # nothing but teeth between its lips
    under, over = z[-1].astype(int)
    ahead = solid[int(x - half):int(x + half) + 1, :y[-1], under:over + 1]
    if ahead.any(1).mean() > 0.7:
        return None
    # a throat goes on behind the jaw
    on = y <= y.min() + 2 * (np.ptp(at[:, 0]) + 1)
    y, z = y[on], z[on]
    def narrows(y, z):
        long, tall = np.ptp(y), z[:, 1] - z[:, 0] + 1
        return long >= 6 and tall[y > y.max() - 0.12 * long].mean() <= 0.75 * tall[y < y.min() + 0.6 * long].mean()
    # it gets narrower to the back, unlike a doorway
    if not narrows(y, z):
        # or has a waist, behind which its throat widens again
        tall = z[:, 1] - z[:, 0] + 1
        waist = len(tall) - 1 - tall[::-1].argmin()
        y, z = y[waist:], z[waist:]
        if tall[waist] > 0.65 * min(tall[:waist + 1].max(), tall[waist:].max()) or not narrows(y, z):
            return None
    long, tall = np.ptp(y), z[:, 1] - z[:, 0] + 1
    hinge = np.array([x, y.max(), z[y > y.max() - 0.12 * long].mean()])
    # a tongue may fill the middle further back than the corners of the mouth
    back = at[(at[:, 1] > hinge[1]) & (abs(at[:, 2] - hinge[2]) < 0.5 * tall.max())]
    if len(back) > 10:
        hinge[1:] = np.percentile(back[:, 1], 95), back[back[:, 1] >= np.percentile(back[:, 1], 80), 2].mean()
        y, z = np.r_[np.arange(int(hinge[1]), y.max(), -1), y], np.r_[np.tile(z[0], (int(hinge[1]) - y.max(), 1)), z]
    # the angle between floor and roof all along the front half, where the teeth meet first
    ahead = y.max() - y
    front = ahead > 0.45 * long
    angle = np.degrees(np.arctan2(z[front, 1] + 1 - hinge[2], ahead[front]) - np.arctan2(z[front, 0] - hinge[2], ahead[front]))
    gape = np.percentile(angle, 30)
    return (hinge, y, z, gape) if gape < 88 else None

def mouth(v, f, head, way):
    """head: the points of its head. way: where its head points. Returns hinge, the share of the lower jaw in each point of the skin, how many degrees it is open, how long it is and how far the head is turned.
    None if there is no open mouth."""
    big = np.ptp(v, 0).max()
    ahead = head[:, :2] @ way[:2]
    snout = head[ahead >= np.quantile(ahead, 0.95)].mean(0)
    @cache
    def look(yaw):
        """The way back from a grid that looks where the head does, and that grid."""
        aside = np.array([[np.cos(yaw), -np.sin(yaw), 0], [np.sin(yaw), np.cos(yaw), 0], [0, 0, 1]])
        return aside, *flesh(v @ aside, f)
    # a horn can pull the bones of a head aside, so where they point only counts when there is nothing straight ahead
    turned = np.arctan2(way[0], -way[1])
    found = ((yaw, at, got) for cheeks in (True, False) for yaw in ([0, turned] if abs(turned) > 0.25 else [0])
        for at in pockets(*look(yaw)[1:], head @ look(yaw)[0], snout @ look(yaw)[0], big, cheeks) if (got := bite(look(yaw)[1], at)))
    yaw, at, got = next(found, (0, None, None))
    if at is None:
        return None
    hinge, y, z, gape = got
    aside, solid, low, cell = look(yaw)
    v = v @ aside
    back, long, wide = y.max(), np.ptp(y), np.ptp(at[:, 0]) + 1
    # the flesh around it, and how far each cell is through the flesh from the floor and from the roof
    lead = np.polyfit(at[:, 1], at[:, 0], 1)[0] if len(at) > 50 else 0
    reach = int(1.3 * max(long, wide))
    middle = hinge - [0, long / 2, 0]
    a, b = np.maximum(middle - reach, 0).astype(int), np.minimum(middle + reach, solid.shape).astype(int)
    box = solid[tuple(slice(*s) for s in zip(a, b))]
    cells = np.argwhere(box) + a
    ix = np.full(solid.shape, -1, np.int32)
    ix[tuple(cells.T)] = np.arange(len(cells))
    i, j, d = [], [], []
    for o in AROUND:
        to = ix[tuple(np.minimum(cells + o, np.array(solid.shape) - 1).T)]
        i.append(np.flatnonzero(to >= 0)), j.append(to[to >= 0]), d.append(np.full((to >= 0).sum(), np.linalg.norm(o)))
    web = coo_matrix(tuple([np.concatenate(d), (np.concatenate(i), np.concatenate(j))]), (len(cells),) * 2).tocsr()
    floor, roof = [], []
    rows = {int(k): r for k, r in zip(y, z)}
    xs = np.arange(at[:, 0].min(), at[:, 0].max() + 1)
    for k, (under, over) in rows.items():
        if back - k < 0.15 * long:
            continue
        mid = int((under + over) / 2)
        for x in xs:
            if solid[x, k, mid]:
                continue
            line = np.flatnonzero(solid[x, k])
            below, above = line[line < mid], line[line > mid]
            if len(below) and under - below[-1] < 0.35 * long:
                floor.append(ix[x, k, below[-1]])
            if len(above) and above[0] - over < 0.35 * long:
                roof.append(ix[x, k, above[0]])
    floor, roof = (np.unique(s) for s in (floor, roof))
    floor, roof = floor[floor >= 0], roof[roof >= 0]
    if min(len(floor), len(roof)) < 10:
        return None
    from_floor, from_roof = (dijkstra(web, False, s, min_only=True) for s in (floor, roof))
    held = np.isfinite(from_floor) & np.isfinite(from_roof)
    share = step((np.divide(from_roof, from_floor + from_roof, out=np.zeros(len(cells)), where=held) - 0.4) / 0.35)
    # how thick the jaw is, unless what is below is the whole body
    thick = []
    for k in y[(back - y) > 0.4 * long]:
        line = solid[int(hinge[0]), int(k), :int(rows[int(k)].mean())][::-1]
        line = line[line.argmax():]
        thick.append(len(line) if line.all() else line.argmin())
    thick = min(np.median(thick), 0.6 * wide, 0.8 * long)
    share *= step((2.2 * thick - from_floor) / (1.1 * thick))
    share *= step(1 + (back - cells[:, 1]) / (0.5 * long))
    # smooth from cell to cell
    near = coo_matrix((np.ones(web.nnz), web.nonzero()), web.shape).tocsr()
    near = near + near.T
    count = np.maximum(np.asarray(near.sum(1)).ravel(), 1)
    for _ in range(3):
        share = 0.4 * share + 0.6 * (near @ share) / count
    tree = cKDTree(cells)
    d, i = tree.query((v - low) / cell - 0.5, 4)
    k = 1 / np.maximum(d, 0.1)
    jaw = (share[i] * k).sum(1) / k.sum(1) * (d[:, 0] < 3)
    jaw[jaw < 0.02] = 0
    return dict(hinge=aside @ (low + (hinge + 0.5) * cell), jaw=jaw, open=min(gape, 54), long=long * cell, yaw=np.degrees(yaw) + np.clip(-np.degrees(np.arctan(lead)), -40, 40))
