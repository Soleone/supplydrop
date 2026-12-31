"""Rigs and moves the creatures of any shape kept on this machine without Blender, measures every clip and compares it with an earlier run.
Not part of `pnpm check`: the bodies are private files. Run with $MESH_MODELS/trellis2/env/bin/python:

    test/mesh_creature_corpus.py OUT                                      measures all into OUT/report.json
    test/mesh_creature_corpus.py OUT --against BASE/report.json --through M1   and checks it against an earlier report
    test/mesh_creature_corpus.py OUT --save dragon,bat       also writes their clips, for rendering

--through: the last finished milestone of the plan, in the order of MILESTONES. Its checks and those before it count."""
import argparse
import hashlib
import json
from multiprocessing import Pool
import os
from pathlib import Path
import sys
from unittest.mock import MagicMock

for name in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS'):
    os.environ.setdefault(name, '1')
import numpy as np

CODE = Path(__file__).resolve().parents[1] / 'mesh/creature'
if 'bpy' not in sys.modules:
    sys.modules.update({name: MagicMock() for name in ('bpy', 'bmesh', 'mathutils', 'mathutils.kdtree', 'mathutils.bvhtree')})
sys.path.insert(0, str(CODE))
import anybody
from anatomy import Anatomy
import skeleton

BODIES = Path.home() / '.cache/work/supplydrop/creatures/anything'
WAYS = dict.fromkeys(('centipede', 'slug', 'snail', 'cobra'), 'crawls') | dict.fromkeys(('shark', 'ray', 'turtle'), 'swims') | dict.fromkeys(('bat', 'dragon', 'moth', 'butterfly', 'eye', 'owlbear', 'skull'), 'flies')
HEAVY = {'dragon': 'heavy'}
MILESTONES = ('M0', 'M1', 'M4a', 'M2a', 'M2b', 'M2c', 'M3', 'M4b', 'M4c', 'M4d', 'M5', 'M6')
AIR = ('Fly', 'Dash', 'Hover', 'TakeOff', 'Land')
# Clips that stretch more skin than before for a good reason, looked at frame by frame, with how much they may, in percent.
FALLS = 'its body now folds its legs and lies on the ground; before, it sank through it or stayed in the air'
SWINGS = 'its tail is found now and swings'
CREASES = 'its legs fold in one plane now, which pulls a little more on the skin around the hips'
HINGES = 'its legs have real bones now and bend at the knee alone, not a little everywhere'
REVIEWED = {
    'hut Death': (0.8, FALLS), 'mimic Death': (1.0, FALLS), 'mushroom Death': (2.6, FALLS), 'rhino Death': (0.6, FALLS), 'sixleg Death': (0.45, FALLS), 'tortoise Death': (1.9, FALLS),
    'mino Death': (0.3, FALLS), 'anky Death': (0.15, FALLS), 'raptor Death': (0.15, FALLS), 'snail Death': (1.8, FALLS), 'wolf Death': (0.45, SWINGS), 'wolf Hit': (0.4, SWINGS),
    'kangaroo Run': (0.55, CREASES), 'sixleg Run': (0.4, CREASES), 'rhino Attack': (0.26, CREASES), 'tortoise Walk': (1.85, CREASES), 'tortoise Threat': (0.36, CREASES), 'tortoise Hit': (1.0, CREASES),
    'hut Walk': (0.18, HINGES), 'hut Run': (0.3, HINGES), 'kangaroo Walk': (0.17, HINGES), 'mimic Walk': (0.68, HINGES), 'wolf Run': (0.21, HINGES),
    'centipede Death': (0.28, FALLS), 'skull Death': (0.19, FALLS), 'skull Threat': (0.16, 'its mouth is found now and opens'),
    'shark Dash': (0.97, 'a hundredth of a percent more than before')}
# what the specialized builds call the same move
OLD_NAMES = {'Attack': 'Bite', 'Crawl': 'Slither'}
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def places():
    """name -> folder of every body."""
    out = {f'{group}/{p.name}': p for group in ('app4', 'app5', 'app6') for p in sorted((BODIES / group).iterdir()) if p.is_dir()}
    out |= {f'compare/{p.name}': p / 'gen' for p in sorted((BODIES / 'compare').iterdir()) if p.is_dir()}
    count = [sum(name.startswith(group) for name in out) for group in ('app4', 'app5', 'app6', 'compare')]
    assert count == [16, 11, 6, 6], f'bodies are missing: {count}'
    return out


def sha(*data):
    return hashlib.sha256(b''.join(data)).hexdigest()[:16]


FITTING = [(CODE / name).read_bytes() for name in ('skeleton.py', 'anatomy.py', 'gape.py')]


def bones(body, fits):
    """The fitted skeleton, kept until the body or the code that fits it changes."""
    kept = fits / f"{sha(body.read_bytes(), *FITTING)}.npz"
    if not kept.exists():
        fits.mkdir(parents=True, exist_ok=True)
        d = np.load(body)
        part = kept.with_suffix(f'.{os.getpid()}.npz')
        np.savez(part, **skeleton.fit(d['v'].astype(float), d['f']))
        part.replace(kept)
    return dict(np.load(kept))


def edges(f):
    return np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)


def normals(v, f):
    return np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])


def at_rest(rig):
    E = edges(rig.f)
    rest = np.linalg.norm(rig.v[E[:, 0]] - rig.v[E[:, 1]], axis=1)
    return E[rest > 1e-6], rest[rest > 1e-6], rig.w.argmax(1), unit(normals(rig.v, rig.f))


def measure(rig, A, P, loops):
    """What is wrong with one clip. Lengths in millimeters, shares in percent."""
    E, rest, main, still = rig.still = getattr(rig, 'still', None) or at_rest(rig)
    on = main[rig.f[:, 0]]
    pulled, pressed, flipped, worst = np.zeros(len(E), bool), np.zeros(len(E), bool), np.zeros(len(rig.f), bool), (0, 0, 0)
    for t, (a, p) in enumerate(zip(A, P)):
        long = np.linalg.norm(p[E[:, 0]] - p[E[:, 1]], axis=1)
        more = long - rest
        # the same as plant.strain
        pulled |= (long > 1.5 * rest) & (more > 0.02)
        pressed |= (long < 0.5 * rest) & (rest > 0.002)
        flipped |= (np.einsum('fab,fb->fa', a[on, :3, :3], still) * unit(normals(p, rig.f))).sum(1) < -0.2
        worst = max(worst, (float(more.max()), t, int(more.argmax())))
    low = P[..., 2].min(1)
    out = dict(frames=len(P), strain=100 * pulled.mean(), pressed=100 * pressed.mean(), flipped=100 * flipped.mean(), pull=1000 * worst[0], pull_at=[worst[1], *sorted(rig.names[main[i]] for i in E[worst[2]])],
        low=1000 * low.min(), low_at=int(low.argmin()), end=1000 * low[-1], under=100 * (P[..., 2] < -0.01).mean(1).max())
    # the exported joints alone have to give the same skin
    v, off = np.c_[rig.v, np.ones(len(rig.v))], 0
    for t in np.linspace(0, len(P) - 1, 5).astype(int):
        off = max(off, abs(np.einsum('vab,vb->va', (rig.w @ A[t, :, :3].reshape(len(A[t]), 12)).reshape(-1, 3, 4), v) - P[t]).max())
    R = A[..., :3, :3]
    out |= dict(off=1000 * off, bent=float(max(abs(np.linalg.det(R) - 1).max(), abs(R @ R.swapaxes(-1, -2) - np.eye(3)).max())), finite=bool(np.isfinite(A).all() and np.isfinite(P).all()))
    step = np.diff(P, axis=0)
    jerk = np.sqrt((np.diff(step, axis=0) ** 2).sum(-1).mean(1))
    out['settles'] = 1000 * float(np.sqrt((step[-4:] ** 2).sum(-1).mean(1)).max())
    if loops:
        out |= dict(gap=1000 * np.linalg.norm(P[0] - P[-1], axis=1).max(), seam=1000 * float(np.sqrt(((step[0] - step[-1]) ** 2).sum(-1).mean())), seam_most=1000 * float(2 * np.quantile(jerk, 0.95)) + 1)
    return {k: round(x, 3) if isinstance(x, (float, np.floating)) else x for k, x in out.items()}


def drift(mover, poses, P, speed):
    """How far a foot that stands flat moves over the ground, in millimeters. poses: what Mover.clips made the clip from."""
    n, most = len(P) - 1, 0
    for i, leg in enumerate(mover.legs):
        v = mover.a.v[leg['foot']]
        sole = leg['foot'][v[:, 2] < v[:, 2].min() + 0.01 * np.ptp(mover.a.v, 0).max()]
        flat = [(t, c['feet'][i]) for t, c in enumerate(poses[:-1])]
        flat = {t for t, (off, tip, free) in flat if off[2] == 0 and not np.any(tip) and free == 0}
        for first in (t for t in flat if t - 1 not in flat and (t or n - 1 not in flat)):
            start, t = P[first][sole, :2].mean(0), first
            # a stance may go on over the end of the loop
            while t % n in flat and t - first < n:
                most = max(most, np.linalg.norm(P[t % n][sole, :2].mean(0) - [0, speed * (t - first) / 24] - start))
                t += 1
    return round(1000 * float(most), 2)


def carried(mover, clips):
    """How a creature on two legs moves its weight: how far its trunk goes from side to side as it walks, in percent of its height, and
    how far that is over the foot that stands, from -1 to 1."""
    A, P, *_ = clips['Walk']
    x = P[:-1][:, mover.body, 0].mean(1)
    lifted = [P[:-1][:, leg['foot'], 2].min(1) > 0.01 for leg in mover.legs]
    over = [(x[t] - x.mean()) * leg['side'] for t in range(len(x)) for leg, up, other in zip(mover.legs, lifted, lifted[::-1]) if other[t] and not up[t]]
    return dict(sway=round(100 * float(np.ptp(x) / mover.a.tall), 2), over=round(float(np.mean(np.sign(over))), 2))


def flown(mover, clips):
    """How the clips of a flyer with legs fit together, in millimeters, and how it holds itself."""
    skin = {name: clips[name][1] for name in (*AIR, 'Idle')}
    at = {name: (lambda A, k: A[:, k, :3, :3] @ mover.J[k] + A[:, k, :3, 3])(clips[name][0], mover.a.root) for name in skin}
    joins = [('TakeOff', 'Hover'), ('Hover', 'Land'), ('Land', 'Idle')]
    ends = lambda x, y: (skin[x][0 if x == 'Hover' else -1], skin[y][0])
    before = lambda x: at[x][-1] - at[x][-2]
    out = dict(gap=max(1000 * float(np.linalg.norm(np.subtract(*ends(x, y)), axis=1).max()) for x, y in joins),
        jump=max(1000 * float(np.linalg.norm(before(x) - (at[y][1] - at[y][0]))) for x, y in joins), folds=bool(mover.folds),
        width=float(np.ptp(skin['Idle'][0][:, 0]) / max(np.ptp(p[:, 0]) for p in skin['Fly'])))
    A = clips['Fly'][0]
    if mover.slope:
        way = np.array([0, -np.cos(np.radians(mover.slope)), np.sin(np.radians(mover.slope))])
        out['trunk'] = float(np.degrees(np.arcsin(np.clip(A[:, mover.a.root, 2, :3] @ way, -1, 1))).mean())
    drops = []
    for leg in mover.legs:
        hip, ankle = leg['joints'][0], leg['joints'][leg['k']]
        z = lambda k: (A[:, k, 2, :3] @ mover.J[k] + A[:, k, 2, 3]).mean()
        # stubs have nothing to tuck
        if leg['long'] > 0.15 * mover.a.size.max():
            drops.append((z(hip) - z(ankle)) / (mover.J[hip, 2] - mover.J[ankle, 2]))
    # from its deepest crouch on, how much of an even climb its trunk makes in the slowest four frames
    z = clips['TakeOff'][1][:, mover.body, 2].mean(1)
    z = z[z[:len(z) // 2].argmin():]
    z = z[:np.flatnonzero(z >= z[0] + 0.95 * (z[-1] - z[0]))[0] + 1]
    out['climb'] = float((z[5:-4] - z[1:-8]).min() / (z[-1] - z[0]) * len(z) / 4)
    feet = [leg['foot'] for leg in mover.legs]
    out['sunk'] = -1000 * min(float(clips[name][1][:, on, 2].min()) for name in ('TakeOff', 'Land') for on in feet)
    # how much sharper than usual the skin changes its speed where one clip follows another
    jerk = lambda p: float(np.sqrt((p ** 2).sum(-1).mean()))
    seam = lambda x, y: jerk((skin[y][1] - skin[y][0]) - (skin[x][-1] - skin[x][-2]))
    usual = {name: 2 * np.quantile([jerk(x) for x in np.diff(skin[name], n=2, axis=0)], 0.95) + 0.001 for name in skin}
    out['seam'] = max(float(seam(x, y) / max(usual[x], usual[y])) for x, y in joins)
    if len(mover.legs) >= 6:
        turned, raised = 0, -1
        for name in ('Fly', 'Dash', 'Hover'):
            A = clips[name][0]
            for leg in mover.legs:
                hip, knee = leg['joints'][:2]
                R = A[:, mover.a.par[hip], :3, :3].swapaxes(-1, -2) @ A[:, hip, :3, :3]
                turned = max(turned, float(np.degrees(np.arccos(np.clip((np.trace(R, axis1=1, axis2=2) - 1) / 2, -1, 1))).max()))
                raised = max(raised, float((R @ (mover.J[knee] - mover.J[hip]) - (mover.J[knee] - mover.J[hip]))[:, 2].max() / leg['long']))
        out |= dict(turned=turned, raised=raised)
    return {k: round(x, 2) if isinstance(x, float) else x for k, x in (out | dict(drop=float(max(drops, default=0)))).items()}


def twitch(rig, A):
    """How fast a joint of a leg turns one way and right back, in degrees per frame."""
    R = A[:, [k for k, name in enumerate(rig.names) if name.startswith('Leg_')], :3, :3]
    if not R.shape[1]:
        return 0
    D = R[1:] @ R[:-1].swapaxes(-1, -2)
    axis = np.stack([D[..., 2, 1] - D[..., 1, 2], D[..., 0, 2] - D[..., 2, 0], D[..., 1, 0] - D[..., 0, 1]], -1)
    way = unit(axis) * np.degrees(np.arccos(np.clip((np.trace(D, axis1=2, axis2=3) - 1) / 2, -1, 1)))[..., None]
    return round(float(np.sqrt(np.maximum(-(way[1:] * way[:-1]).sum(-1), 0)).max()), 1)


def flick(rig, A):
    """The most a joint of a tail turns against the one it hangs on, in degrees per frame."""
    on = [k for k, name in enumerate(rig.names) if name.startswith('Tail')]
    if not on:
        return 0
    R = A[:, [rig.par[k] for k in on], :3, :3].swapaxes(-1, -2) @ A[:, on, :3, :3]
    D = R[1:] @ R[:-1].swapaxes(-1, -2)
    return round(float(np.degrees(np.arccos(np.clip((np.trace(D, axis1=2, axis2=3) - 1) / 2, -1, 1))).max()), 1)


def boneless(mover):
    """The least stiff bone between a knee and an ankle: how much of the skin around its middle moves with it alone, in percent, and the
    most by which the bones of a pair differ in their share of the leg."""
    a, stiff, shares = mover.a, [], []
    for leg in mover.legs:
        ids = leg['joints'][:leg['k'] + 1]
        x = a.at[ids]
        shares.append(leg['bend'].line)
        for i, (p, q) in enumerate(zip(x, x[1:])):
            t = (a.v - p) @ (q - p) / ((q - p) @ (q - p))
            on = (a.w[:, ids].sum(1) > 0.9) & (a.w.argmax(1) == ids[i]) & (abs(t - 0.5) < 0.15)
            # a thigh is held by the body too
            if i and on.sum() > 10:
                stiff.append(float((a.w[on, ids[i]] > 0.9).mean()))
    size = lambda line: (lambda x: x / x.sum())(np.linalg.norm(np.diff(line, axis=0), axis=1))
    uneven = [1.0 if len(shares[i]) != len(shares[j]) else float(abs(size(shares[i]) - size(shares[j])).max()) for i, j in enumerate(mover.across) if j is not None]
    return dict(stiff=round(100 * min(stiff, default=1), 1), uneven=round(100 * max(uneven, default=0), 1), bones=max((leg['k'] for leg in mover.legs), default=0))


def reared(rig, clips):
    """How a snake holds its head, in percent of its length: how high it lies above its body at rest, how far it draws it back to strike,
    how far it then goes in six frames, and how far its hind part slips meanwhile."""
    long, on = np.ptp(rig.v[:, 1]), rig.w.argmax(1)
    skull = on == rig.names.index('Head')
    hind = rig.v[:, 1] > np.quantile(rig.v[:, 1], 0.67)
    idle, bite = clips['Idle'][1], clips['Attack'][1]
    y = bite[:, skull, 1].mean(1)
    back = y[:20].argmax()
    out = dict(up=idle[:, skull, 2].mean() - np.median(idle[..., 2]), back=y[back] - y[0], far=y[back] - y[back:back + 7].min(), slip=np.linalg.norm(bite[:, hind] - bite[:1, hind], axis=2).mean(1).max())
    return {k: round(100 * float(x / long), 1) for k, x in out.items()}


def check_rig(rig):
    n = len(rig.names)
    assert len(set(rig.names)) == n and sum(p < 0 for p in rig.par) == 1, 'names or roots'
    assert all(p < i for i, p in enumerate(rig.par)) or all(len(path_up(rig.par, i)) <= n for i in range(n)), 'parents go in circles'
    assert rig.w.min() >= 0 and abs(rig.w.sum(1) - 1).max() < 1e-6 and np.isfinite(rig.v).all(), 'weights'


def path_up(par, i):
    out = [i]
    while par[out[-1]] >= 0 and len(out) <= len(par):
        out.append(par[out[-1]])
    return out


def one(job):
    """Everything about one body. folder: where its clips are written, or None."""
    name, place, fits, folder, weight = job
    way = WAYS.get(Path(name).name, 'walks')
    f, d = np.load(place / 'body.npz')['f'], bones(place / 'body.npz', fits)
    made = {}
    a = Anatomy(d['v'], d['joints'], d['parents'].tolist(), d['skin'], d['feet'].tolist(), d['sockets'].tolist())
    out = dict(input=sha((place / 'body.npz').read_bytes()), way=way, size=a.size.round(3).tolist(), found=str(a), skull=round(100 * float(a.under[a.skull].mean()), 1) if a.head is not None else None)

    class Watched(anybody.Mover):
        def __init__(self, *args):
            super().__init__(*args)
            made['mover'] = self

        def clips(self):
            made['poses'] = super().clips()
            return made['poses']

        def deliver(self):
            # with the joints that are not exported
            made['clips'] = super().deliver()
            return made['clips']

    plain, anybody.Mover = anybody.Mover, Watched
    try:
        rig, clips, looping = anybody.build(d, f, way, weight or HEAVY.get(Path(name).name, 'normal'))
    except anybody.Reject as reason:
        return name, out | dict(reject=str(reason), clips={})
    finally:
        anybody.Mover = plain
    m = made.get('mover')
    check_rig(rig)
    out['clips'] = {}
    if m:
        out |= dict(legs=[l['side'] for l in m.legs], neck=len(m.neck), spine=len(m.spine), tail=len(m.tail), wings=len(m.wings), limbs=[p.side for p in m.limbs], jaw=m.jaw is not None, hip=round(1000 * float(m.h)))
    for clip, (A, P, speed, miss) in clips.items():
        loops = clip in looping
        facts = measure(rig, A, P, loops) | dict(loops=loops, speed=round(float(speed), 3), miss=round(miss, 2))
        if loops and m and m.legs and isinstance(made['poses'][clip][0][0], dict):
            facts['drift'] = drift(m, made['poses'][clip][0], P, speed)
        facts['flick'] = flick(rig, A) if m else 0
        if clip == 'Death':
            facts['twitch'] = twitch(rig, A)
        out['clips'][clip] = facts
    if not m:
        out['snake'] = reared(rig, clips)
    if way == 'walks' and len(m.legs) == 2:
        out['weight'] = carried(m, made['clips'])
    if m and m.legs:
        out['bones'] = boneless(m)
    if 'Hover' in clips:
        out['flight'] = flown(m, made['clips'])
    if folder:
        folder.mkdir(parents=True, exist_ok=True)
        np.savez(folder / 'rigged.npz', names=np.array(rig.names), parents=rig.par, bind=rig.bind, skin_v=rig.v, skin_f=rig.f, skin_w=rig.w)
        for clip, (A, P, _, _) in clips.items():
            np.savez(folder / f'{clip}.npz', M=np.array(A) @ rig.bind, P=np.array(P, np.float32))
        (folder / 'clips.json').write_text(json.dumps({clip: dict(frames=x['frames'], loops=x['loops'], metres_per_second=x['speed']) for clip, x in out['clips'].items()}))
    return name, out


def check(now, base, through):
    """Every way in which a report breaks a rule, as lines of text. Rules of later milestones don't count yet."""
    due = lambda milestone: MILESTONES.index(milestone) <= MILESTONES.index(through)
    out = []
    say = lambda *words: out.append(' '.join(map(str, words)))
    for name in base:
        if name not in now:
            say(name, 'is missing')
            continue
        a, b = now[name], base[name]
        if 'reject' in a and 'reject' not in b:
            say(name, 'is rejected:', a['reject'])
        if gone := b['clips'].keys() - a['clips'].keys():
            say(name, 'lost', *sorted(gone))
        if due('M2c') and Path(name).name == 'raptor' and not (4 <= a['weight']['sway'] <= 10 and a['weight']['over'] > 0.5):
            say(name, 'does not carry its weight over its feet:', a['weight'])
        if due('M3') and (fly := a.get('flight')):
            if fly['gap'] > 5 or fly['jump'] > 10:
                say(name, f"jumps between its clips in the air, {fly['gap']} mm and {fly['jump']} mm per frame")
            if fly['folds'] and fly['width'] > 0.75:
                say(name, f"stands with its wings {100 * fly['width']:.0f}% open")
            if abs(fly.get('trunk', 0)) > 20 or fly['drop'] > 0.6 and 'turned' not in fly:
                say(name, 'does not stretch out in flight:', fly)
            if low := {clip: a['clips'][clip]['low'] for clip in ('Fly', 'Dash', 'Hover') if a['clips'][clip]['low'] < 200}:
                say(name, 'flies too low:', low)
            if due('M6'):
                if fly['climb'] < 0.2:
                    say(name, f"stops in its climb, {100 * fly['climb']:.0f}% of its mean speed")
                if fly['seam'] > 1:
                    say(name, f"jolts between its clips in the air, {fly['seam']} times as much as it may")
                if fly['sunk'] > 10:
                    say(name, f"puts a foot {fly['sunk']} mm into the ground as it takes off or lands")
                if fly.get('turned', 0) > 30 or fly.get('raised', 0) > 0.15:
                    say(name, 'throws its legs up in the air:', fly)
        if due('M4b') and Path(name).name == 'cobra':
            head = a.get('snake', dict(up=0, back=0, far=0, slip=0))
            if head['up'] < 4 or head['back'] < 4 or head['far'] < 12 or head['slip'] > 3:
                say(name, 'does not hold its head and strike as a snake:', head)
        if due('M4c') and (leg := a.get('bones')) and (leg['stiff'] < 15 or leg['uneven'] > 15 or leg['bones'] > 3):
            say(name, 'has legs like hoses:', leg)
        if due('M5') and Path(name).name in ('snail', 'slug') and a.get('legs'):
            say(name, 'walks on its frills')
        old = BODIES / name / 'old/clips.json'
        old = json.loads(old.read_text()) if old.exists() else {}
        for clip, x in a['clips'].items():
            y, at = b['clips'].get(clip, {}), f'{name} {clip}'
            grounded = a['way'] in ('walks', 'crawls') or a['way'] == 'flies' and clip not in AIR
            if not x['finite'] or x['bent'] > 1e-4 or x['off'] > 0.01:
                say(at, 'has broken transforms')
            if x['loops'] and x['gap'] > 0.01:
                say(at, f"does not close, {x['gap']} mm")
            if x['loops'] and x['seam'] > x['seam_most']:
                say(at, f"jolts where it starts again, {x['seam']} of {x['seam_most']} mm")
            most = max(y.get('strain', 0) + 0.1, 100 * old.get(OLD_NAMES.get(clip, clip), {}).get('stretched', 0), REVIEWED.get(f'{Path(name).name} {clip}', (0,))[0])
            if x['strain'] > most:
                say(at, f"stretches {x['strain']}% of the skin, not {most:.2f}%")
            # a leg that gives in doesn't have to reach its place
            if clip != 'Death' and x['miss'] > max(10, y.get('miss', 0) + 2):
                say(at, f"misses the ground by {x['miss']} mm")
            if x.get('drift', 0) > max(10, y.get('drift', 0) + 2):
                say(at, f"slides {x['drift']} mm")
            least = -10 if clip == 'Death' and due('M2b') else min(y.get('low', 0), -18) - 2
            if grounded and x['low'] < least:
                say(at, f"goes {-x['low']} mm into the ground at frame {x['low_at']}, not {-least}")
            if due('M4d') and clip != 'Hit' and x.get('flick', 0) > 15:
                say(at, f"flicks its tail, {x['flick']} degrees per frame")
            if due('M4b') and x.get('twitch', 0) > 20:
                say(at, f"twitches with a leg, {x['twitch']} degrees per frame")
            if clip == 'Death' and due('M2b'):
                if grounded and abs(x['end']) > 5:
                    say(at, f"ends {x['end']} mm above the ground")
                if x['settles'] > 3:
                    say(at, f"still moves {x['settles']} mm per frame at its end")
            if y and x['loops'] != y['loops']:
                say(at, 'no longer loops' if y['loops'] else 'loops now')
    return out


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument('out', type=Path)
    ask.add_argument('--against', type=Path)
    ask.add_argument('--through', choices=MILESTONES, default='M0')
    ask.add_argument('--only', help='names such as dragon,compare/bat')
    ask.add_argument('--save', default='', help='the same')
    ask.add_argument('--weight', choices=('light', 'normal', 'heavy'), help='for every body, instead of its own')
    ask.add_argument('--workers', type=int, default=2)
    ask = ask.parse_args()
    named = lambda name, words: name in words.split(',') or Path(name).name in words.split(',')
    wanted = {name: p for name, p in places().items() if not ask.only or named(name, ask.only)}
    # the same body may lie in two places
    first = {}
    for name, p in wanted.items():
        first.setdefault(sha((p / 'body.npz').read_bytes()), name)
    names = {name: first[sha((p / 'body.npz').read_bytes())] for name, p in wanted.items()}
    ask.out.mkdir(parents=True, exist_ok=True)
    jobs = [(name, wanted[name], ask.out.parent / 'fits', ask.out / name if named(name, ask.save) else None, ask.weight) for name in sorted(first.values(), key=lambda name: -(wanted[name] / 'body.npz').stat().st_size)]
    done = {}
    with Pool(ask.workers) as pool:
        for name, facts in pool.imap_unordered(one, jobs):
            done[name] = facts
            print(name, facts['found'], facts.get('reject', ''), flush=True)
    report = {name: done[same] | (dict(same_as=same) if same != name else {}) for name, same in names.items()}
    code = sha(*(p.read_bytes() for p in sorted(CODE.glob('*.py'))))
    (ask.out / 'report.json').write_text(json.dumps(dict(code=code, python=sys.version.split()[0], numpy=np.__version__, bodies=report), indent=1))
    base = json.loads(ask.against.read_text())['bodies'] if ask.against else report
    wrong = check(report, {name: x for name, x in base.items() if name in wanted}, ask.through)
    print(*wrong, f'{len(done)} bodies, {len(wrong)} rules broken', sep='\n')
    sys.exit(bool(wrong))


if __name__ == '__main__':
    main()
