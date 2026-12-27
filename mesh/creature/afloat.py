"""Lay a generated swimmer out straight, facing -Y, at the length swim.py is tuned for, and measure its body between the fins.
blender -b -P afloat.py -- in.glb folder shark|fish|dolphin|whale. Writes shape.blend, shape.npz and spine.npz for mouth.py, or reject.txt."""
import sys, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from body import Reject, load, save, without_scraps
from fit import surface_points
from gate import torn
from insect import facing, tree_of
from straighten import LENGTH, smooth
# where the skull ends, as a share of the length
SKULL = {'shark': 0.20, 'fish': 0.24, 'dolphin': 0.22, 'whale': 0.26}
# whose tail fin lies flat
FLUKES = ('dolphin', 'whale')

def rows(p, at, value, few=8):
    """A value of the points around each place along the body, smoothed. Places with few points get that of the ones beside them."""
    near = [p[abs(p[:, 1] - y) < 0.02 * LENGTH] for y in at]
    out = np.array([value(q) if len(q) > few else np.nan for q in near])
    known = np.isfinite(out)
    return smooth(np.interp(at, at[known], out[known])[:, None], 2)[:, 0]

def lay(v, f, kind):
    v = (v - (v.min(0) + v.max(0)) / 2) * LENGTH / np.ptp(v[:, :2], 0).max()
    p = surface_points(v, f, 60000)
    a = facing(p)
    v = v @ np.array([[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]]).T
    v = (v - (v.min(0) + v.max(0)) / 2) * LENGTH / np.ptp(v[:, 1])
    p = surface_points(v, f, 60000)
    # a head is round, a tail fin is thin
    thick = [np.median(abs(q[:, ::2] - np.median(q[:, ::2], 0)), 0).min() for q in (p[abs(side * p[:, 1] + 0.42 * LENGTH) < 0.04 * LENGTH] for side in (1, -1))]
    if thick[0] < thick[1]:
        v, p = v * [-1, -1, 1], p * [-1, -1, 1]
    if np.ptp(v[:, 0]) > 1.2 * LENGTH:
        raise Reject('This mesh is wider than it is long')
    at = np.linspace(-LENGTH / 2, LENGTH / 2, 61)
    bent = rows(p, at, lambda q: np.median(q[:, 0]))
    for x in (v, p):
        x[:, 0] -= np.interp(x[:, 1], at, bent)
    q = p[::40]
    tree = tree_of(q)
    lopsided = np.mean([min(tree.find(x)[2], 0.1) for x in q * [-1, 1, 1]])
    print('lopsided', lopsided.round(4))
    if lopsided > 0.035:
        raise Reject('Its left and right side are too different, as if two of them were melted together')
    v[:, 2] -= v[:, 2].min()
    p[:, 2] -= p[:, 2].min()
    # fins that stand on the back or hang below are thinner than the body
    body = p[(abs(p[:, 0]) > 0.012 * LENGTH) & (abs(p[:, 0]) < 0.12 * LENGTH)]
    low, high = (rows(body, at, lambda q: np.percentile(q[:, 2], k)) for k in (6, 94))
    mid = (low + high) / 2
    # above the fins at its sides
    x = np.interp(p[:, 1], at, mid), np.interp(p[:, 1], at, high - low)
    half = rows(p[(p[:, 2] > x[0]) & (p[:, 2] < x[0] + 0.3 * x[1])], at, lambda q: np.percentile(abs(q[:, 0]), 60))
    across, along = (2, 0) if kind in FLUKES else (0, 2)
    core = abs(p[:, across] - (x[0] if across else 0)) < 0.02 * LENGTH
    tall = rows(p[core], at, lambda q: np.ptp(np.percentile(q[:, along], [3, 97])))
    back = np.flatnonzero((at > 0.1 * LENGTH) & (at < 0.45 * LENGTH))
    root = at[back[tall[back].argmin()]]
    head = -LENGTH / 2 + SKULL[kind] * LENGTH
    print('tail fin from', root.round(3), 'half width', half[::6].round(3), 'middle', mid[::6].round(3), 'size', np.ptp(v, 0).round(3))
    return v, dict(y=at, half=half, mid=mid, belly=low, root=root, head=np.array([0, head, np.interp(head, at, mid)]))

if __name__ == '__main__':
    src, out, kind = sys.argv[sys.argv.index('--') + 1:]
    try:
        body, v, f = without_scraps(load(src)[0])
        if reason := torn(v, f):
            raise Reject(reason)
        v, spine = lay(v, f, kind)
        save(body, v, out + '/shape.blend')
        np.savez(out + '/shape.npz', v=v, f=f)
        np.savez(out + '/spine.npz', **spine)
    except Reject as reason:
        (Path(out) / 'reject.txt').write_text(str(reason))
