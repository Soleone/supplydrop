"""Cut a mouth into a closed muzzle: split the skin along the mouth line and line both halves, so a jaw bone can open it.
blender -b -P mouth.py -- folder fangs|snout|flat|beak. snout: fangs in a long head on a neck that comes from below. Writes mouth.blend and mouth.npz (v, f, the closed mesh, jaw share per vertex, hinge)."""
import bpy, bmesh, sys, numpy as np
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
sys.path.insert(0, str(Path(__file__).parent))
from fit import fit, pieces, surface_points
from weights import step
out, kind = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.open_mainfile(filepath=out + '/shape.blend')
m = np.load(out + '/shape.npz')
v, f = (m['v'].astype(float), m['f'])
upright = swims = False
if (Path(out) / 'spine.npz').exists():
    # a snake or lizard, measured by straighten.py, or the head of a minotaur or werewolf, by waist.py
    spine = np.load(out + '/spine.npz')
    head = spine['head']
    upright, swims = 'tall' in spine, 'root' in spine
    H = float(spine['tall']) if upright else 2.5 * np.ptp(v[v[:, 1] < head[1], 2])
    below = kind in ('beak', 'snout')
else:
    J, info = fit(v, f)
    below = kind in ('beak', 'snout') or info['neck'] is not None
    head = J['b_Head_05']
    H = info['height']

# loose whiskers must not count
l = pieces(v, f)
main = np.bincount(l).argmax()
p = surface_points(v, f[l == main], 300000)
p = p[(p[:, 1] < head[1]) & (p[:, 2] > head[2] - 0.4 * H)]
nose = p[p[:, 1] < np.percentile(p[:, 1], 0) + 0.012 * H].mean(0)
back = np.array([*(head - nose)[:2], 0])
L = np.linalg.norm(back)
back /= L
side = np.array([-back[1], back[0], 0])
up = np.array([0, 0, 1.0])
q = p - nose
d, x = (q @ back, q @ side)
slab = lambda k: q[(abs(d - k * L) < 0.03 * L) & (abs(x) < 0.12 * L)][:, 2]
def lips():
    """Height above the nose, slope and depth of the mouth the mesh has: the skin faces down above it and up below it. None if it has none."""
    t = v[f[l == main]]
    c = t.mean(1) - nose
    way = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]) / 2
    on = (c @ back < 0.7 * L) & (abs(c @ side) < L) & (abs(c[:, 2]) < 0.8 * L)
    # the front counts most, folds behind the corner don't
    y, z, way = c[on] @ back, c[on, 2], way[on] * (1 - np.clip(c[on] @ back / (0.7 * L), 0, 1))[:, None]
    # both have to be there at each spot along the mouth
    spot = np.clip(y / (0.05 * L), 0, 14).astype(int)
    best = (0.07 * L,)
    for slope in np.arange(-0.4, 0.61, 0.1):
        n = (up - back * slope) / np.hypot(1, slope)
        for at in np.linspace(-0.5, 0.05, 56) * L:
            d = (z - at - slope * y) / (0.05 * L)
            fold = -np.sign(d) * (way @ n) * np.maximum(1 - abs(d), 0)
            both = np.minimum(*(np.bincount(spot[k], fold[k], 15) for k in (d > 0, d < 0))).clip(0)
            # long faint lips rather than one deep fold
            if np.sqrt(both).sum() > best[0]:
                best = (np.sqrt(both).sum(), at, slope, 0.05 * L * (1 + np.searchsorted(np.cumsum(both), 0.95 * both.sum())))
    return best[1:] or None
# nose tip to underside of the chin
chin = min((np.percentile(slab(k), 4) for k in (0.1, 0.15, 0.2, 0.25) if len(slab(k)) > 20))
h = -chin
rise = 0.5 * (head[2] - nose[2] + 0.54 * h) / L
if below:
    # A beak is hooked, so its tip tells nothing, and a neck from below says nothing about the slope. They close a little above their underside.
    low, top = np.array([np.percentile(slab(k), (4, 96)) for k in (0.15, 0.32)]).T
    line = low + 0.36 * (top - low)
    rise = float(np.clip((line[1] - line[0]) / (0.17 * L), -0.4, 0.75))
    h = (top - low)[0]
    nose = nose + up * (line[0] - 0.15 * L * rise + 0.54 * h)
drop, reach = 0.54 * h, 0.5 * L
seen = swims and lips()
if seen:
    drop, rise = -seen[0], seen[1]
    # one that is open already is cut on from its corner
    reach = float(np.clip(seen[2] + 0.2 * L, reach, 0.85 * L))
    # a beak is thin at its tip
    h = max([h, *(rise * k * L - drop - np.percentile(slab(k), 4) for k in (0.15, 0.3, 0.45) if len(slab(k)) > 20)])
    print('mouth seen', round(drop / L, 3), 'below the nose, its corner', round(seen[2] / L, 2), 'behind it')
u = back + up * rise
u /= np.linalg.norm(u)
n = np.cross(side, u)
n *= np.sign(n[2])
a = nose - up * drop
hinge = a + u * 0.9 * L
print('nose to skull', round(L, 3), 'nose to chin', round(h, 3), 'mouth slope deg',
    round(float(np.degrees(np.arctan(rise))), 1), 'head turned deg', round(float(np.degrees(np.arctan2(back[0],
    back[1]))), 1))
body = bpy.data.objects['Creature']
count0 = len(v)
bm = bmesh.new()
bm.from_mesh(body.data)
bmesh.ops.triangulate(bm, faces=bm.faces)
bm.verts.index_update()
loose = {i for t in f[l != main].tolist() for i in t}
# how far behind the nose, along the mouth
gone = lambda w: (np.array(w.co) - a) @ u
F = [x for x in bm.faces if x.verts[0].index not in loose and min(map(gone, x.verts)) < reach and
    (abs((np.array(x.calc_center_median()) - nose) @ side) < 1.1 *
    L) and (abs((np.array(x.calc_center_median()) - nose)[2]) < 1.5 * L)]
G = list({w for x in F for w in x.verts} | {e for x in F for e in x.edges} | set(F))
cut = bmesh.ops.bisect_plane(bm, geom=G, plane_co=Vector(a), plane_no=Vector(n), dist=1e-06)['geom_cut']
E = [e for e in cut if isinstance(e, bmesh.types.BMEdge) and max(map(gone, e.verts)) < reach]
key = lambda w: tuple(np.round(w.co, 5))
near_ = {}
for e in E:
    i, j = map(key, e.verts)
    near_.setdefault(i, set()).add(j)
    near_.setdefault(j, set()).add(i)

def parts():
    left = set(near_)
    while left:
        todo = [left.pop()]
        g = set(todo)
        while todo:
            for j in near_[todo.pop()] & left:
                left.discard(j)
                g.add(j)
                todo.append(j)
        yield g
g = max(parts(), key=lambda g: np.ptp(np.array(list(g)), 0).sum())
if seen:
    # an open mouth leaves one strip at each cheek, and around each tooth
    g = set().union(*(q for q in parts() if ((np.array(list(q)) - a) @ u).max() > 0.9 * reach))
pts = np.array(list(g))
s = (pts - a) @ u
x = (pts - a) @ side
bins = np.linspace(s.min(), s.max(), 26)
near = p[abs((p - a) @ n) < 0.15 * h]
ns, nx = ((near - a) @ u, abs((near - a) @ side))

# outermost lip on one side, nose to corner
def edge(way):
    r = []
    for lo, hi in zip(bins, bins[1:]):
        # whiskers stick out but have little skin
        w = nx[(ns >= lo - 0.02 * L) & (ns <= hi + 0.02 * L)]
        most = 1.15 * np.percentile(w, 80) if len(w) else 0
        k = (s >= lo) & (s <= hi) & (way * x > 0) & (way * x <= most)
        if k.any():
            i = np.flatnonzero(k)[np.argmax(way * x[k])]
            r.append((x[i], s[i]))
    return r
right, left = (edge(-1), edge(1))
if min(len(right), len(left)) < 3:
    (Path(out) / 'reject.txt').write_text('The head of this mesh has no clear mouth')
    sys.exit()
rim = np.array(right[::-1] + left)
bmesh.ops.split_edges(bm, edges=E)
head_skin = BVHTree.FromPolygons([tuple(q) for q in v], [tuple(t) for t in f[l == main].tolist()])

def inside(q):
    w = Vector(a + side * q[0] + u * q[1] + n * q[2])
    c, way, _, _ = head_skin.find_nearest(w)
    return (w - c).dot(way) < 0
# Lining: a sheet over the rim, hollowed away from it so an open mouth has depth.
seg = np.stack([rim, np.roll(rim, -1, 0)], 1)
# an open mouth has no lip in front that the lining could hang on, so it arches there, and shows its own teeth
gap = [(right[0][0] * k + left[0][0] * (1 - k), max(right[0][1], left[0][1]) + 0.05 * L, 0) for k in (0.35, 0.5, 0.65)]
agape = bool(seen) and not all(inside(q) for q in gap)
if agape:
    seg = np.delete(seg, len(right) - 1, 0)
print('open already', agape)

def off(q):
    d = seg[:, 1] - seg[:, 0]
    t = np.clip(((q - seg[:, 0]) * d).sum(1) / np.maximum((d * d).sum(1), 1e-12), 0, 1)
    return np.linalg.norm(seg[:, 0] + t[:, None] * d - q, axis=1).min()
gx, gs = np.meshgrid(np.linspace(rim[:, 0].min(), rim[:, 0].max(), 13)[1:-1],
    np.linspace(rim[:, 1].min(), rim[:, 1].max(), 17)[1:-1])
inner = [q for q in np.c_[gx.ravel(), gs.ravel()] if off(q) > 0.02 * L]
co, _, tris, _, _, _ = delaunay_2d_cdt([Vector(q) for q in [*rim, *inner]], [], [list(range(len(rim)))], 1, 1e-06)
co = np.array([tuple(q) for q in co])
d = np.array([off(q) for q in co])
deep = np.minimum(0.9 * d, 0.15 * L if agape else 0.3 * h)

def hollow(q, up, e):
    """How deep it can be there without coming out through a lip that does not reach as far as the other."""
    if agape and not inside((*q, 0)):
        # behind the roof or floor the mouth has already
        for t in np.arange(0.0125, 0.4, 0.0125) * L:
            if inside((*q, up * t)):
                return t + 0.0125 * L
    if agape:
        # from the air into a jaw, but not out at its other side
        been = [inside((*q, up * e * t)) for t in np.linspace(0, 1, 17)]
        far = next((i for i in range(1, 17) if been[i - 1] and not been[i]), 17)
        return e * max(far - 2, 0) / 16 if far < 17 else e
    for less in (*0.7 ** np.arange(6), 0):
        if inside((*q, up * e * less)):
            break
    return e * less
uv = bm.loops.layers.uv.active
mat = bpy.data.materials.new('Mouth')
mat.use_nodes = True
q = mat.node_tree.nodes['Principled BSDF'].inputs
q['Base Color'].default_value = (0.09, 0.012, 0.012, 1)
q['Roughness'].default_value = 0.45
mat.diffuse_color = (0.09, 0.012, 0.012, 1)
body.data.materials.append(mat)
slot = len(body.data.materials) - 1
sheet = {}
for up in (1, -1):
    vs = [bm.verts.new(a + side * q[0] + u * q[1] + n * (up * (hollow(q, up, e) + 1e-05))) for q, e in zip(co, deep)]
    sheet[up] = vs
    for t in tris:
        t = [vs[i] for i in t]
        x = bm.faces.new(t)
        x.normal_update()
        if x.normal.dot(Vector(n)) * up > 0:
            x.normal_flip()
        x.material_index = slot
        x.smooth = True

# Teeth stand on the lining, just inside the lips; the tongue lies in the lower half.
def paint(name, c, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    q = m.node_tree.nodes['Principled BSDF'].inputs
    q['Base Color'].default_value = c
    q['Roughness'].default_value = rough
    m.diffuse_color = c
    body.data.materials.append(m)
    return len(body.data.materials) - 1
extra = {1: [], -1: []}

# a closed tube through rings of points, ending in a tip
def blob(way, rings, slot):
    vs = [[bm.verts.new(a + side * p[0] + u * p[1] + n * p[2]) for p in r] for r in rings]
    extra[way] += [w for r in vs for w in r]
    k = len(vs[0])
    F = [bm.faces.new((r[i], r[(i + 1) % k], t[(i + 1) % k], t[i])) for r,
        t in zip(vs, vs[1:]) for i in range(k)] + [bm.faces.new(vs[0]), bm.faces.new(vs[-1])]
    for x in F:
        x.material_index = slot
        x.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=F)

# inside the closed head, with a little skin to spare
def hidden(rings):
    for p in np.concatenate(rings):
        w = Vector(a + side * p[0] + u * p[1] + n * p[2])
        c, nn, _, dist = head_skin.find_nearest(w)
        if (w - c).dot(nn) > 0 or dist < 0.02 * h:
            return False
    return True
fangs = kind in ('fangs', 'snout')
if kind != 'beak' and not agape:
    ivory = paint('Teeth', (0.62, 0.55, 0.4, 1), 0.35)
    pink = paint('Tongue', (0.3, 0.07, 0.07, 1), 0.5)
    mid = np.array([0, rim[:, 1].mean()])
    for way in (1, -1):
        # nose to corner
        for lip in (rim[:len(right)][::-1], rim[len(right):]):
            g = np.r_[0, np.cumsum(np.linalg.norm(np.diff(lip, axis=0), axis=1))]
            for i, k in enumerate(np.linspace(0.06, 0.72, 8 if fangs else 7)):
                at = np.array([np.interp(k * g[-1], g, lip[:, j]) for j in (0, 1)])
                big = fangs and i == (2 if way > 0 else 1)
                # grazers have a gap behind the front teeth
                if kind == 'flat' and 0.3 < k < 0.55:
                    continue
                size = min(0.6 * h if big else (0.2 + 0.05 * (i % 2)) * h if fangs else 0.2 * h, 0.2 * L)
                r = min(0.09 * h if big else 0.06 * h if fangs else 0.09 * h, 0.03 * L)
                tipw = 0.12 if fangs else 0.75
                # the largest tooth nearest the lip that a closed mouth still hides
                for fit_ in range(24):
                    grow = 0.88 ** (fit_ // 4)
                    q = at + (mid - at) * (0.1 + 0.08 * (fit_ % 4))
                    gum = 0.8 * min(0.9 * off(q), 0.3 * h)
                    rr, ss = (r * grow, size * grow)
                    rings = [[(q[0] + rr * w * np.cos(t), q[1] + rr * w * np.sin(t), way * z) for t in
                        np.linspace(0, 2 * np.pi, 9)[:-1]] for w, z in ((1, gum), (1, 0.0), (0.75, -0.5 * ss), (tipw,
                        -ss))]
                    if hidden(rings):
                        blob(way, rings, ivory)
                        break
                else:
                    print('no room for tooth', way, i)
    wide_ = 0.3 * np.ptp(rim[:, 0])
    s0, s1 = (rim[:, 1].min(), rim[:, 1].max())
    span = s1 - s0
    rings = []
    # each slice as wide as the closed head can hide
    for k, w in ((0.05, 0.8), (0.2, 0.95), (0.35, 1), (0.5, 0.95), (0.62, 0.85), (0.72, 0.7), (0.8, 0.3)):
        for grow in 0.88 ** np.arange(12):
            ring = [(mid[0] + grow * wide_ * w * np.cos(t), s1 - span * k,
                -0.2 * h + 0.1 * h * max(grow, 0.5) * w * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 9)[:-1]]
            if hidden([ring]):
                rings.append(ring)
                break
    if len(rings) > 2:
        blob(-1, rings, pink)
    print('tongue slices', len(rings))
# Lower jaw share: full under the mouth line, easing out at the mouth corner and towards the throat.
bm.verts.index_update()
low = np.zeros(len(bm.verts))
for x in bm.faces:
    under = (np.array(x.calc_center_median()) - a) @ n < 0
    if under:
        for w in x.verts:
            low[w.index] = 1
for w in sheet[1] + extra[1]:
    low[w.index] = 0
inside = [w.index for w in sheet[-1] + extra[-1]]
low[inside] = 1
bm.to_mesh(body.data)
bm.free()
body.data.calc_loop_triangles()
V = np.array([w.co for w in body.data.vertices])
T = np.array([t.vertices[:] for t in body.data.loop_triangles])
along = (V - a) @ u
depth = -(V - a) @ n
# nothing pulls at the corners, or the back of the lining tears open
corner = min(right[-1][1], left[-1][1])
lip = low * step((corner - along) / (0.3 * reach))
chin = step(depth / (0.35 * h))
chin[inside] = 0
# the chest of a minotaur or werewolf starts right under its chin
deepest = 0.75 if upright else 1.5
jaw = np.maximum(lip, chin) * low * step((0.9 * L - along) / (0.45 * L)) * (abs((V - a) @ side) < 1.1 * L) * (depth <
    deepest * h)
l = pieces(V, T)
main = np.bincount(l).argmax()
# a loose whisker moves with one jaw, in one piece
for k in set(l.tolist()) - {main}:
    i = np.unique(T[l == k])
    if V[i, 1].min() < head[1] and i.max() < count0:
        jaw[i] = float(depth[i].mean() > 0 and along[i].mean() < 1.2 * reach and (depth[i].mean() < 1.5 * h))
body.data.update()
np.savez(out + '/mouth.npz', v=V, f=T, closed_v=v, closed_f=f, jaw=jaw, hinge=hinge)
bpy.ops.wm.save_as_mainfile(filepath=out + '/mouth.blend')
print('mouth cut edges', len(E), 'rim', len(rim), 'jaw vertices', int((jaw > 0.5).sum()))
