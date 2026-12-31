"""A creature of any shape, by what its mesh looks like and not by what animal it is.
blender -b -P anybody.py -- read in.glb folder             writes body.blend and body.npz (v, f) for skeleton.py
blender -b -P anybody.py -- move folder walks|crawls|swims|flies light|normal|heavy  reads bones.npz and writes mouth.blend, rigged.npz, one file per clip and clips.json
Either writes reject.txt when the mesh is not worth rigging."""
import sys, bpy, numpy as np
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).parent))
from act import PACE, Mover, turn
from anatomy import Anatomy
from body import Reject, load, save, without_scraps
from gate import torn
from reptile import deliver
import snake
# Meters. The later steps assume about this size; bake.py gives the creature its own back.
LENGTH = 1.5

def read(source, folder):
    body, v, f = without_scraps(load(source)[0])
    if reason := torn(v, f):
        raise Reject(reason)
    v = (v - v.min(0)) * LENGTH / np.ptp(v, 0).max()
    save(body, v, folder / 'body.blend')
    np.savez(folder / 'body.npz', v=v, f=f)

def give_jaw(a, mouth):
    """Shuts a mouth that was modelled open and gives it a joint. Returns the joint."""
    hinge, long, side = mouth['hinge'], mouth['long'], turn(0, mouth['yaw'])
    # legs right below a big mouth are no part of it
    share = mouth['jaw'] * (1 - a.w[:, [k for leg in a.legs for k in a.below(leg.joints[0])]].sum(1))
    shut = (a.v - hinge) @ (side @ turn(-mouth['open']) @ side.T).T + hinge
    # turned up, the lower lip may reach past the upper one
    ahead, over = -(shut - hinge) @ side[:, 1], a.v[share < 0.01]
    tip = np.flatnonzero(share > 0.95)[ahead[share > 0.95].argmax()] if (share > 0.95).any() else ahead.argmax()
    near = over[(np.linalg.norm((over - shut[tip])[:, :2] @ side[:2, 0:1], axis=1) < 0.15 * long) & (abs(over[:, 2] - shut[tip, 2] - 0.05 * long) < 0.1 * long)]
    back = np.clip(ahead[tip] + 0.03 * long + ((near - hinge) @ side[:, 1]).min(), 0, 0.25 * long) if len(near) else 0
    a.v = a.v + share[:, None] * (shut + back * side[:, 1] - a.v)
    spine = a.path(a.head if a.head is not None else a.root)
    # the bones that ended in the snout and in the chin are part of the skull
    for k in a.below(a.root)[::-1]:
        if a.par[k] >= 0 and a.at[k, 1] < hinge[1] - 0.05 * long and np.linalg.norm(a.at[k] - hinge) < 1.3 * long:
            a.w[:, a.par[k]] += a.w[:, k]
            a.w[:, k] = 0
    skull = spine[a.w[(share < 0.01) & (np.linalg.norm(a.v - hinge, axis=1) < long)][:, spine].sum(0).argmax()]
    a.w = np.c_[a.w * (1 - share)[:, None], share]
    a.at = np.r_[a.at, [hinge]]
    a.par.append(int(skull))
    a.kids[skull].append(len(a.par) - 1)
    a.kids.append([])
    return len(a.par) - 1

def names(a, jaw):
    out = [f'Body_{i}' for i in range(len(a.par))]
    count = {}
    for part in a.legs + a.parts:
        kind = part.kind.capitalize() + {1: '_L', -1: '_R', 0: ''}[part.side]
        count[kind] = count.get(kind, 0) + 1
        for i, k in enumerate(part.joints):
            out[k] = f'{kind}_{count[kind]}_{i + 1}'
    out[a.root] = 'Root'
    if jaw is not None:
        out[jaw] = 'Jaw'
    return out

def build(d, f, way, weight='normal'):
    """Its rig, its clips as reptile.deliver takes them, and which of them loop. d: what skeleton.py found."""
    a = Anatomy(d['v'], d['joints'], d['parents'].tolist(), d['skin'], d['feet'].tolist(), d['sockets'].tolist())
    print('found', a)
    if way == 'walks' and len(a.legs) < 2:
        raise Reject('No legs stand apart on this mesh')
    jaw = give_jaw(a, d) if 'jaw' in d else None
    print('jaw', jaw is not None)
    if way == 'crawls' and not a.many_legs() and (line := snake.middle(a)) is not None:
        return snake.build(a, f, *line, jaw, PACE[weight])
    mover = Mover(a, way, jaw, d['yaw'] if 'jaw' in d else 0, weight)
    if way == 'flies' and {np.sign(a.at[k, 0]) for k in mover.wings} != {-1, 1}:
        raise Reject('No wings stand out on both sides of this mesh')
    clips = mover.deliver()
    # joints that only follow another are no use in a game
    keep = [k for k in range(len(a.par)) if k not in mover.still]
    par = [next((keep.index(j) for j in a.path(k)[-2::-1] if j in keep), -1) for k in keep]
    bind = np.tile(np.eye(4), (len(keep), 1, 1))
    bind[:, :3, 3] = a.at[keep]
    label = names(a, jaw)
    rig = SimpleNamespace(names=[label[k] for k in keep], par=np.array(par), bind=bind, v=a.v, f=f, w=a.w[:, keep], legs=False)
    return rig, {name: (A[:, keep], P, speed, 1000 * miss) for name, (A, P, speed, miss, _) in clips.items()}, [name for name, clip in clips.items() if clip[4]]

def move(folder, way, weight):
    rig, clips, loops = build(np.load(folder / 'bones.npz'), np.load(folder / 'body.npz')['f'], way, weight)
    bpy.ops.wm.open_mainfile(filepath=str(folder / 'body.blend'))
    bpy.data.objects['Creature'].data.vertices.foreach_set('co', rig.v.astype(np.float32).ravel())
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'mouth.blend'))
    deliver(folder, rig, clips, loops)

if __name__ == '__main__':
    what, *args = sys.argv[sys.argv.index('--') + 1:]
    folder = Path(args[what == 'read'])
    try:
        read(args[0], folder) if what == 'read' else move(folder, *args[1:])
    except Reject as reason:
        (folder / 'reject.txt').write_text(str(reason))
