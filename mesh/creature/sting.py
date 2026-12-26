"""The tail of a scorpion, or a snake for a tail, on another animal. It comes off before the animal is rigged, which then is one like any other with a
stub, and goes back on with joints and moves of its own.
blender -b -P sting.py -- off in.glb folder. Writes beast.blend, with the tail as Part, and part.npz, or reject.txt.
blender -b -P sting.py -- on folder Sting|TailBite. Changes mouth.blend, rigged.npz, the clips and clips.json. clips.py makes the move it strikes with, which has that name."""
import bmesh, bpy, sys, json, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from body import arrays, load, marked, save, without_scraps
from fit import surface_points
from gate import torn
from human import between, spin
from insect import ACTIONS, SIZE, STRIKE, TAIL, branches, bridged, follow, tree_of
from plant import strain
from reptile import turn, unit
from straighten import Reject
from walk import curve
from weights import step
# the Fox's own tail
OLD = (13, 14, 15)
SCORPION = ACTIONS['scorpion']
COIL, HIGH = SCORPION['Hit']['tail'][4], SCORPION['Grab']['tail'][10]
# How steep each of its joints is in the clips of a four-legged animal, 0 is straight back, 90 up and 180 forwards, and how far it
# bends to its right. None is the shape the mesh has.
TAILS = {
 'Bite': ({0: None, 7: COIL, 12: HIGH, 26: None}, {0: 0, 26: 0}), 'Swipe': ({0: None, 8: COIL, 13: HIGH, 28: None}, {0: 0, 8: 12, 13: -16, 28: 0}),
 'Headbutt': ({0: None, 9: COIL, 14: HIGH, 30: None}, {0: 0, 30: 0}), 'Pounce': ({0: None, 9: COIL, 16: HIGH, 24: COIL, 36: None}, {0: 0, 36: 0}),
 'Howl': ({0: None, 24: HIGH, 50: HIGH, 72: None}, {0: 0, 20: 10, 38: -10, 54: 6, 72: 0}), 'Rear': ({0: None, 17: COIL, 36: HIGH, 48: None}, {0: 0, 17: 8, 27: -8, 48: 0}),
 'Hit': (SCORPION['Hit']['tail'], SCORPION['Hit']['sway']),
 **dict.fromkeys(('Sting', 'TailBite'), (SCORPION['Sting']['tail'], {0: 0, 40: 0})),
}
# What its last joint is called
END = {'Sting': 'Stinger', 'TailBite': 'SnakeHead'}
def off(src, folder):
    body, v, f = without_scraps(load(src)[0])
    if reason := torn(v, f):
        raise Reject(reason)
    v = (v - (v.min(0) + v.max(0)) / 2) * SIZE / np.ptp(v, 0).max()
    v[:, 2] -= v[:, 2].min()
    body.data.vertices.foreach_set('co', v.astype(np.float32).ravel())
    p = bridged(surface_points(v, f, 60000))
    away, line, thick, at = raised(p, v[:, 2].max())
    back = unit(line[0][:2] - np.median(p, 0)[:2])
    # An animal is often drawn with the tail it was born with as well. A hind foot is on the ground, a wing far to the side.
    for tip, far, long in branches(p):
        behind, aside = (tip - line[0])[:2] @ back, (tip - line[0])[:2] @ [-back[1], back[0]]
        if tip[2] > 0.06 and behind > 0 and abs(aside) < 0.12 and long > 0.12 and np.linalg.norm(tip - line[-1]) > 0.1:
            take_off(body, p, tip, far)
            v, f = arrays(body)
            if torn(v, f):
                raise Reject('This mesh has a second tail')
            p = bridged(surface_points(v, f, 60000))
            away, line, thick, at = raised(p, v[:, 2].max())
            print('took off a tail of', round(long, 3))
            break
    # its first rings are still the back of the body
    k = np.argmax(thick <= 1.4 * np.median(thick))
    line, thick, at = line[k:], thick[k:], at[k:]
    if at[0] < 0.4:
        raise Reject('The tail of this mesh is too short')
    # the sting or the head starts at the narrowest place near the end
    end = (at < 0.42 * at[0]) & (at > 0.12 * at[0])
    sting = np.flatnonzero(end)[thick[end].argmin()]
    ks = [*np.linspace(0, sting, TAIL).round().astype(int), len(line) - 1]
    # the animal keeps a stub, by which its rump is found
    c = np.argmax(at < 0.88 * at[0])
    way = unit(line[c + 3] - line[c - 3])
    print('tail', at[0].round(3), 'thick', np.median(thick).round(3), 'cut at', line[c].round(3))
    part(body, line[c], way, thick[c], away < at[c], p)
    v, _ = arrays(body)
    save(body, v, folder / 'beast.blend')
    np.savez(folder / 'part.npz', joints=line[ks], thick=thick[ks], top=at[ks], p=p, away=away)

def raised(p, top):
    """Its new tail: how far each point is from the tip, and the line through its middle."""
    # The longest thing off the ground that stays thin, which a wing does not. The bulb of a sting is much thicker than its point.
    lines = [(away, *follow(p, tip, away, np.inf)) for tip, away, _ in branches(p) if tip[2] > 0.35 * top]
    if not lines:
        raise Reject('This mesh has no raised tail')
    return max(lines, key=lambda x: x[3][0])

def take_off(body, p, tip, away):
    """Cuts off what ends at that tip, close to the body, and closes the skin."""
    line, thick, at = follow(p, tip, away, np.inf)
    # up to where it gets much thicker
    c = min(np.argmax(thick <= 1.5 * np.median(thick)) + 2, len(line) - 4)
    way = unit(line[c + 3] - line[max(c - 3, 0)])
    part(body, line[c], way, thick[c], away < at[c], p)
    bpy.data.objects.remove(bpy.data.objects['Part'])
    for name in ('was', 'lid'):
        body.data.attributes.remove(body.data.attributes[name])

def part(body, middle, way, thick, beyond, p):
    """Cuts the mesh across the tail. What is beyond that moves into an object of its own."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    near = [f for f in bm.faces if np.linalg.norm(np.array(f.calc_center_median()) - middle) < 3 * thick]
    geom = {*near, *(e for f in near for e in f.edges), *(v for f in near for v in f.verts)}
    bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-5, plane_co=middle, plane_no=way)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    was = bm.verts.layers.float_vector.new('was')
    bm.faces.layers.int.new('lid')
    for v in bm.verts:
        v[was] = v.co
    bm.to_mesh(body.data)
    bm.free()
    v, f = arrays(body)
    c = v[f].mean(1) - middle
    gone = marked(tree_of(p), beyond, v, f)
    here = np.linalg.norm(c, axis=1) < 2.5 * thick
    gone[here] = c[here] @ way > 0
    other = body.copy()
    other.data = body.data.copy()
    other.name = 'Part'
    bpy.context.scene.collection.objects.link(other)
    for thing, drop in ((body, gone), (other, ~gone)):
        bm = bmesh.new()
        bm.from_mesh(thing.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.flatnonzero(drop)], context='FACES')
        if thing is body:
            lid = bm.faces.layers.int['lid']
            rim = [e for e in bm.edges if e.is_boundary and all(abs((np.array(v.co) - middle) @ way) < 1e-4 and np.linalg.norm(np.array(v.co) - middle) < 3 * thick for v in e.verts)]
            new = bmesh.ops.triangulate(bm, faces=bmesh.ops.holes_fill(bm, edges=rim)['faces'])['faces']
            for x in new:
                x[lid] = 1
            print('rim', len(rim), 'lid', len(new))
        bm.to_mesh(thing.data)
        bm.free()

def join(folder):
    """The mesh in one piece again. Returns it, where each vertex was when the cut was made, and which one of the animal it is, or -1."""
    bpy.ops.wm.open_mainfile(filepath=str(folder / 'mouth.blend'))
    body, other = (bpy.data.objects[x] for x in ('Creature', 'Part'))
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.from_mesh(other.data)
    was, lid, own = bm.verts.layers.float_vector['was'], bm.faces.layers.int['lid'], bm.verts.layers.int.new('own')
    bm.verts.ensure_lookup_table()
    for i, v in enumerate(bm.verts):
        v[own] = i if i < len(body.data.vertices) else -1
    spot = lambda v: tuple(round(x, 4) for x in v[was])
    covered = [f for f in bm.faces if f[lid]]
    rim = {spot(v): v for f in covered for v in f.verts}
    pairs = {v: rim[spot(v)] for v in bm.verts if v[own] < 0 and spot(v) in rim}
    print('joined at', len(pairs), 'of', len(rim), 'places')
    bmesh.ops.delete(bm, geom=covered, context='FACES_KEEP_BOUNDARY')
    bmesh.ops.weld_verts(bm, targetmap=pairs)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.ensure_lookup_table()
    places, numbers = np.array([v[was][:] for v in bm.verts]), np.array([v[own] for v in bm.verts])
    bm.to_mesh(body.data)
    bm.free()
    bpy.data.objects.remove(other)
    return body, places, numbers

class Tailed:

    def __init__(self, folder, strike):
        d = dict(np.load(folder / 'rigged.npz'))
        t = np.load(folder / 'part.npz')
        body, was, own = join(folder)
        mine = own >= 0
        v = np.zeros((len(own), 3))
        v[mine] = d['skin_v'][own[mine]]
        # it goes where the animal's rump went
        rump = mine & (np.linalg.norm(was - t['joints'][0], axis=1) < 0.2)
        A = np.linalg.lstsq(np.c_[was[rump], np.ones(rump.sum())], v[rump], rcond=None)[0]
        moved = lambda x: np.c_[x, np.ones(len(x))] @ A
        print('rump moved by a fit that misses', np.linalg.norm(moved(was[rump]) - v[rump], axis=1).max().round(4), 'at', rump.sum())
        v[~mine] = moved(was[~mine])
        self.joints = moved(t['joints'])
        size = np.linalg.norm(self.joints[-1] - self.joints[0]) / np.linalg.norm(t['joints'][-1] - t['joints'][0])
        body.data.vertices.foreach_set('co', v.astype(np.float32).ravel())
        body.data.update()
        _, f = arrays(body)
        # the old tail makes way
        keep = [i for i in range(len(d['names'])) if i not in OLD]
        new = {i: k for k, i in enumerate(keep)}
        self.keep, self.hold, self.first = keep, new[int(d['parents'][OLD[0]])], len(keep)
        w = np.zeros((len(v), len(keep) + TAIL))
        skin = d['skin_w'].copy()
        skin[:, d['parents'][OLD[0]]] += skin[:, OLD].sum(1)
        w[np.ix_(mine, range(len(keep)))] = skin[np.ix_(own[mine], keep)]
        # each joint is as far from the tip as its ring of skin
        tree = tree_of(t['p'])
        away = np.array([t['away'][[i for _, i, _ in tree.find_n(x, 6)]].mean() for x in was])
        top, thick = t['top'], t['thick']
        on = step((top[0] - away) / (4 * thick[0]) + 0.25)[:, None]
        past = np.stack([np.ones(len(away)), *(step((top[k] - away) / (2 * thick[k]) + 0.5) for k in range(1, TAIL))], 1)
        w *= 1 - on
        w[:, self.first:] = on * (past - np.c_[past[:, 1:], 0 * away])
        np.put_along_axis(w, np.argsort(w, 1)[:, :-4], 0, 1)
        self.w = w / w.sum(1, keepdims=True)
        bind = np.tile(np.eye(4), (len(keep) + TAIL, 1, 1))
        bind[:len(keep)] = d['bind'][keep]
        bind[self.first:, :3, 3] = self.joints[:-1]
        self.v, self.bind, self.old = v, bind, d
        names = [*(str(d['names'][i]) for i in keep), *(f'Tail{k + 1}' for k in range(TAIL - 1)), END[strike]]
        par = [new[int(d['parents'][i])] if d['parents'][i] >= 0 else -1 for i in keep] + [self.hold, *range(self.first, self.first + TAIL - 1)]
        self.d = dict(names=np.array(names), parents=np.array(par), bind=bind, skin_v=v, skin_f=f, skin_w=self.w, fused=np.zeros((0, 3), int))
        way = np.diff(self.joints, axis=0)
        self.long = np.linalg.norm(way, axis=1)
        self.rest = np.degrees(np.unwrap(np.arctan2(way[:, 2], way[:, 1])))
        off = [np.linalg.norm(np.cross(v[self.w[:, self.first + k] > 0.6] - self.joints[k], unit(way[k])), axis=1) for k in range(TAIL)]
        self.thick = np.array([np.percentile(x, 98) if len(x) else size * thick[k] for k, x in enumerate(off)])
        print('tail at rest', self.rest.round().tolist(), 'long', self.long.sum().round(3))

    def strike(self, hold, skin):
        """The way over the animal, as it stands in that frame, that brings the sting farthest in front of its nose and low there."""
        q = (np.c_[skin, np.ones(len(skin))] @ np.linalg.inv(hold).T)[:, :3]
        q = q[(self.w[:, self.first:].sum(1) < 0.01) & (abs(q[:, 0] - self.joints[0, 0]) < 1.2 * self.thick[0])]
        nose = q[:, 1].min()
        # how high the animal is under each place
        edge = 0.03
        cell = lambda y: np.clip(((y + 2) / edge).astype(int), 0, 133)
        top = np.full(134, -1.0)
        np.maximum.at(top, cell(q[:, 1]), q[:, 2])
        top = np.max([top, np.roll(top, 1), np.roll(top, -1)], 0)
        at = np.linspace(1, TAIL, 30)
        thick = np.interp(at, range(TAIL + 1), [*self.thick, 0])

        def cost(way):
            start, end, bend = way
            a = np.radians([*(start + (end - start) * np.linspace(0, 1, TAIL - 1) ** bend), end + 30])
            line = np.r_[[self.joints[0, 1:]], self.joints[0, 1:] + np.cumsum(self.long[:, None] * np.stack([np.cos(a), np.sin(a)], 1), 0)]
            y, z = (np.interp(at, range(TAIL + 1), x) for x in line.T)
            inside = max((top[cell(y)] + thick - z).max(), 0)
            return max(line[-1, 0] - nose + 0.15, 0) + 0.4 * line[-1, 1] + 50 * inside, np.degrees(a), line[-1]
        value, a, tip = min((cost((start, end, bend)) for start in range(40, 131, 6) for end in range(160, 221, 5) for bend in (0.4, 0.55, 0.75, 1)), key=lambda x: x[0])
        print('strike', a.round().tolist(), 'tip', tip.round(3), 'nose', nose.round(3), 'cost', round(float(value), 2))
        return a

    def angles(self, name, M, P, loops):
        """How steep each joint is and how far it bends to its right, per frame."""
        n = len(M)
        t = np.arange(n)
        late = np.arange(TAIL)
        if name in TAILS:
            shape, sway = TAILS[name]
            strike = next((f for f, a in shape.items() if a == STRIKE), None)
            if strike is not None:
                strike = self.strike(M[strike, 2] @ np.linalg.inv(self.bind[2]), P[strike])
            steep = curve({f: self.rest if a is None else strike if a == STRIKE else a for f, a in shape.items()}, t)
            aside = curve(sway, t)[:, 0]
            return steep, np.cumsum([aside[np.maximum(t - 2 * k, 0)] / TAIL for k in late], 0).T
        wave = 2 * np.pi * t[:, None] / max(n - 1, 1)
        if name == 'Death':
            loose = step((t - 6) / 24)[:, None]
            return self.rest + loose * (np.array([20, 0, -10, -10, 0, 10]) - self.rest), loose * np.linspace(5, 30, TAIL)
        beats, much = (1, 2.5) if name in ('Idle', 'Eat') else (2, 3)
        return self.rest + much * np.sin(beats * wave - 0.45 * late), 1.6 * much * (np.sin(wave - 0.5 * late) + np.sin(0.5 * late)) * np.linspace(0.3, 1, TAIL)

    def add(self, name, M, P, loops):
        """The clip with its tail."""
        n = len(M)
        out = np.zeros((n, len(self.bind), 4, 4))
        out[:, :self.first] = M[:, self.keep]
        steep, sway = self.angles(name, out, P, loops)
        limp = step((np.arange(n) - 10) / 16) if name == 'Death' else np.zeros(n)
        inv = np.linalg.inv(self.bind)
        for f in range(n):
            hold = out[f, self.hold] @ inv[self.hold]
            end = hold[:3, :3] @ self.joints[0] + hold[:3, 3]
            for k in range(TAIL):
                a = np.radians(steep[f, k])
                aside = np.array([0, -np.sin(a), np.cos(a)])
                T = hold[:3, :3] @ spin(aside, sway[f, k]) @ turn(steep[f, k] - self.rest[k], 0, 0)
                way = T @ (self.joints[k + 1] - self.joints[k])
                floor = self.thick[k] - end[2]
                if way[2] < floor or limp[f]:
                    # it stops at the ground, and a dead one lies on it
                    z = np.clip(floor, -0.9 * self.long[k], 0.9 * self.long[k])
                    flat = unit(way[:2]) * np.sqrt(self.long[k] ** 2 - z ** 2)
                    turned = between(way, np.array([*flat, z])) if way[2] < floor else between(way, unit(way) * (1 - limp[f]) + limp[f] * unit(np.array([*flat, z])))
                    T, way = turned @ T, turned @ way
                b = self.first + k
                out[f, b, :3, :3], out[f, b, :3, 3], out[f, b, 3, 3] = T, end, 1
                end = end + way
        P = np.einsum('vj,fjab,vb->fva', self.w, (out @ inv)[:, :, :3], np.c_[self.v, np.ones(len(self.v))], optimize=True)
        return out, P

def on(folder, strike):
    rig = Tailed(folder, strike)
    report = json.loads((folder / 'clips.json').read_text())
    inv = np.linalg.inv(rig.bind[:rig.first])
    # the skin of the rest was measured before the tail came
    near = dict(rig.d, skin_f=rig.d['skin_f'][(rig.w[:, rig.first:].sum(1) > 0)[rig.d['skin_f']].any(1)])
    for name, facts in report.items():
        M = np.load(folder / f'{name}.npz')['M'].astype(float)
        # the animal alone, for the way of the sting over it
        body = np.einsum('vj,fjab,vb->fva', rig.w[:, :rig.first], (M[:, rig.keep] @ inv)[:, :, :3], np.c_[rig.v, np.ones(len(rig.v))], optimize=True)
        M, P = rig.add(name, M, body, facts['loops'])
        np.savez(folder / f'{name}.npz', M=M, P=P)
        facts.update(stretched=round(max(facts['stretched'], strain(near, P)), 4), lowest_mm=round(float(P[..., 2].min()) * 1000, 1))
        print(name, facts)
    np.savez(folder / 'rigged.npz', **rig.d)
    (folder / 'clips.json').write_text(json.dumps(report))
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'mouth.blend'))

if __name__ == '__main__':
    what, *rest = sys.argv[sys.argv.index('--') + 1:]
    if what == 'on':
        on(Path(rest[0]), rest[1])
    else:
        try:
            off(rest[0], Path(rest[1]))
        except Reject as reason:
            (Path(rest[1]) / 'reject.txt').write_text(str(reason))
