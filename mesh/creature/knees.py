"""The bones of a leg: a thigh, a shin, below a hock one more, and a foot. A skeleton found in a mesh has joints wherever its line fits
best, and a leg that bends at each of them looks like a hose. Both legs of a pair bend at the same places."""
import numpy as np
from weights import step
# points along a leg at which it may bend
PLACES = 24

def lengths(line):
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]

def on(line, s):
    """The point this far along a line."""
    at = lengths(line)
    return np.stack([np.interp(s, at, x) for x in line.T], -1)

def pairs(a):
    """For each leg the one across from it, or None."""
    foot = [a.at[leg.joints[-1], 1] for leg in a.legs]
    row = {side: sorted((i for i, leg in enumerate(a.legs) if leg.side == side), key=lambda i: foot[i]) for side in (-1, 1)}
    out = [None] * len(a.legs)
    if len(row[-1]) == len(row[1]):
        for i, j in zip(row[-1], row[1]):
            out[i], out[j] = j, i
        return out
    nearest = lambda i: min(row[-a.legs[i].side], key=lambda j: abs(foot[i] - foot[j]))
    if row[-1] and row[1]:
        for i in row[1]:
            if nearest(nearest(i)) == i:
                out[i], out[nearest(i)] = nearest(i), i
    return out

def ankle_height(a, leg):
    """How far above its toes the foot begins: where the line first comes near the ground, a heel leaves it or it goes on nearly flat."""
    line = a.at[leg.joints]
    z = line[:, 2] - line[:, 2].min()
    knee = a.at[a.sockets.get(leg.joints[-1], leg.joints[0]), 2]
    steep = -np.diff(line[:, 2]) > 0.6 * np.linalg.norm(np.diff(line, axis=0), axis=1)
    for i in range(1, len(line)):
        heel = i < len(line) - 1 and any(kid != leg.joints[i + 1] for kid in a.kids[leg.joints[i]]) and z[i] < 0.4 * knee
        flat = i > 1 and not steep[i:].any() and z[i] < 0.45 * z[0]
        if heel or i > 1 and (line[i, 2] < 0.25 * knee or flat):
            return z[i]
    return 0

def bent(lines, hock=True):
    """The shares of the way from hip to ankle at which these legs bend: at a knee, or at a knee and a hock."""
    s = np.linspace(0, 1, PLACES + 1)
    dense = [on(line, s * lengths(line)[-1]) for line in lines]
    def off(i, j):
        """How far the pieces between two places are from straight, together."""
        total = 0
        for line in dense:
            way = line[j] - line[i]
            d = line[i:j + 1] - line[i]
            d = d - np.outer(d @ way, way) / max(way @ way, 1e-12)
            total += (d ** 2).sum() / lengths(line)[-1] ** 2
        return total
    n, short, thigh = PLACES, PLACES // 5, round(0.3 * PLACES)
    one = min(range(round(0.38 * PLACES), n - short + 1), key=lambda i: off(0, i) + off(i, n))
    rough = np.sqrt((off(0, one) + off(one, n)) / n / len(lines))
    # one that is nearly straight bends in its middle
    if np.sqrt(off(0, n) / n / len(lines)) < 0.025:
        return [0.5]
    if not hock or one <= 0.62 * n and rough < 0.025:
        return [min(one / n, 0.62)]
    knee, hock = min(((i, j) for i in range(thigh, n - 2 * short + 1) for j in range(i + short, n - short + 1)), key=lambda p: off(0, p[0]) + off(*p) + off(p[1], n))
    # the knee above a hock may hardly show
    plain = off(0, hock)
    if plain - off(0, knee) - off(knee, hock) < 0.3 * plain or plain < 1e-3:
        knee = round(hock / 2)
    return [knee / n, hock / n]

def place_along(a, joints, at):
    """How far along the old line of its joints each point of the skin lies, on the bones that already carry it."""
    line, w = a.at[joints], a.w[:, joints]
    best, out = np.full(len(a.v), np.inf), np.zeros(len(a.v))
    for i, (p, q) in enumerate(zip(line, line[1:])):
        way = q - p
        t = np.clip((a.v - p) @ way / max(way @ way, 1e-12), 0, 1)
        far = np.linalg.norm(a.v - p - t[:, None] * way, axis=1)
        carried = w[:, i] + (w[:, i + 1] if i == len(line) - 2 else 0)
        nearer = (far < best) & (carried >= 0.3 * w.max(1))
        best[nearer], out[nearer] = far[nearer], (at[i] + t * np.linalg.norm(way))[nearer]
    # a last joint alone carries what lies beyond it
    return np.where(np.isfinite(best), out, at[-1]), np.where(np.isfinite(best), best, 0)

def thick(a, ids, node):
    """How far the skin of a leg is from its line around this place."""
    at = lengths(a.at[ids])
    s, off = place_along(a, ids, at)
    near = (abs(s - node) < 0.1 * at[-1]) & (a.w[:, ids].sum(1) > 0.5)
    return np.median(off[near]) if near.any() else 0.05 * at[-1]

def rebuild(a, leg, ankle, bends):
    """Gives a leg these joints and its skin to them. ankle: how far along its line the foot begins. Returns its joints."""
    ids = list(leg.joints)
    line = a.at[ids]
    at = lengths(line)
    toes = [s for s in at[1:] if s > ankle + 0.15 * (at[-1] - ankle) + 1e-6]
    nodes = [0, *(b * ankle for b in bends), ankle, *toes]
    nodes = nodes[:max(len(ids), len(bends) + 2)]
    s, off = place_along(a, ids, at)
    around = [thick(a, ids, node) for node in nodes]
    was = a.w[:, ids].sum(1)
    # what is clearly part of the thigh follows it from a little below the hip on, instead of being held back by the belly
    skin = np.maximum(was, step((was - 0.5) / 0.5) * step((s / nodes[1] + 0.1) / 0.6) * step(3 - off / around[1]))
    # what is hardly part of it lets go, or the leg would drag the flank of a rhino along
    lets_go = skin * step(skin / 0.45)
    skin = lets_go / np.maximum(lets_go + 1 - skin, 1e-9)
    skin[was > 0.98] = was[was > 0.98]
    a.w *= ((1 - skin) / np.maximum(1 - was, 1e-9))[:, None]
    share = np.ones((len(nodes) + 1, len(a.v)))
    for i, node in enumerate(nodes[1:], 1):
        ends = [*nodes, at[-1]]
        band = max(min(1.3 * around[i], 0.45 * (node - ends[i - 1]), 0.45 * max(ends[i + 1] - node, 0.1 * at[-1])), 1e-6)
        share[i] = np.minimum(share[i - 1], step((s - node + band) / (2 * band)))
    # and nothing of the trunk follows a shin
    share[1:] *= step((was - 0.25) / 0.35)
    share[-1] = 0
    side = [(kid, at[i]) for i, k in enumerate(ids) for kid in a.kids[k] if kid not in ids]
    a.w[:, ids] = 0
    while len(ids) < len(nodes):
        # a leg without a knee gets one
        ids.append(len(a.par))
        a.at, a.w = np.r_[a.at, a.at[:1]], np.c_[a.w, np.zeros(len(a.v))]
        a.par.append(-1)
        a.kids.append([])
    kept, idle = ids[:len(nodes)], ids[len(nodes):]
    for i, k in enumerate(kept):
        a.at[k] = on(line, nodes[i])
        a.w[:, k] = skin * (share[i] - share[i + 1])
        a.par[k] = kept[i - 1] if i else a.par[k]
        a.kids[k] = kept[i + 1:i + 2]
    for k in idle:
        a.par[k], a.kids[k] = kept[0], []
        a.at[k] = a.at[kept[0]]
        a.kids[kept[0]].append(k)
    for kid, was in side:
        a.par[kid] = kept[max(i for i, node in enumerate(nodes) if node <= was + 1e-6)]
        a.kids[a.par[kid]].append(kid)
    return kept

def down_to(line, h):
    """A line from its beginning to the last place that is this high above its lowest one."""
    z = line[:, 2] - line[:, 2].min()
    k = max((i for i in range(len(z) - 1) if z[i] > h + 1e-9), default=0)
    t = np.clip((z[k] - h) / max(z[k] - z[k + 1], 1e-9), 0.05, 1)
    return np.r_[line[:k + 1], [line[k] + t * (line[k + 1] - line[k])]]

def give_knees(a):
    """Rebuilds all legs. Returns for each which of its joints is the ankle and which leg stands across from it."""
    across = pairs(a)
    high = [ankle_height(a, leg) for leg in a.legs]
    line = lambda leg, h: down_to(a.at[leg.joints], h)
    bends = [None] * len(a.legs)
    for i, j in enumerate(across):
        if bends[i]:
            continue
        both = [i] if j is None else [i, j]
        high[i] = max(high[k] for k in both)
        lines = [line(a.legs[k], high[i]) for k in both]
        bends[i] = bent(lines)
        if len(bends[i]) > 1:
            ends = [bends[i][-1] * lengths(l)[-1] for l in lines]
            # one that is shorter below its hock than thick has its ankle there
            if all(lengths(l)[-1] - s < 1.2 * thick(a, a.legs[k].joints, s) for k, l, s in zip(both, lines, ends)):
                high[i] = max(on(l, s)[2] - a.at[a.legs[k].joints, 2].min() for k, l, s in zip(both, lines, ends))
                bends[i] = bent([line(a.legs[k], high[i]) for k in both], False)
        if j is not None:
            high[j], bends[j] = high[i], bends[i]
    for i, leg in enumerate(a.legs):
        a.legs[i] = leg._replace(joints=rebuild(a, leg, lengths(line(leg, high[i]))[-1], bends[i]))
    a.measure()
    return [(len(b) + 1, j) for b, j in zip(bends, across)]
