"""A creature of any shape, by what its mesh looks like and not by what animal it is.
blender -b -P anybody.py -- read in.glb folder             writes body.blend and body.npz (v, f) for skeleton.py
blender -b -P anybody.py -- move folder walks|crawls|swims  reads bones.npz and writes mouth.blend, rigged.npz, one file per clip and clips.json
Either writes reject.txt when the mesh is not worth rigging."""
import sys, bpy, numpy as np
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).parent))
from act import Mover, turn
from anatomy import Anatomy
from body import Reject, load, save, without_scraps
from gate import torn
from reptile import deliver
from shut import jaws
# Meters. The later steps assume about this size; bake.py gives the creature its own back.
LENGTH = 1.5

def read(source, folder):
    body, v, f = without_scraps(load(source)[0])
    if reason := torn(v, f):
        raise Reject(reason)
    v = (v - v.min(0)) * LENGTH / np.ptp(v, 0).max()
    save(body, v, folder / 'body.blend')
    np.savez(folder / 'body.npz', v=v, f=f)

def length(mouth):
    return mouth['hinge'][1] - mouth['shut'][mouth['jaw'] > 0.99, 1].min()

def torn_by(v, f, mouth):
    """The share of the edges on a jaw that get much longer when it opens."""
    share, hinge = mouth['jaw'][:, None], mouth['hinge']
    opened = mouth['shut'] * (1 - share) + ((mouth['shut'] - hinge) @ turn(32).T + hinge) * share
    E = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    E = E[(mouth['jaw'][E] > 0).any(1)]
    longer = np.linalg.norm(opened[E[:, 0]] - opened[E[:, 1]], axis=1) - np.linalg.norm(v[E[:, 0]] - v[E[:, 1]], axis=1)
    return (longer > 0.1 * length(mouth)).mean()

def give_jaw(a, f):
    """Shuts a mouth that was modelled open and gives it a joint. Returns the joint, or None if there is no mouth."""
    # the skull ends at one of the joints between the snout and the middle of the body
    spine = a.path(a.head if a.head is not None else a.root)
    ahead = [k for k in spine[::-1] if a.at[k, 1] > a.v[:, 1].min() + 0.06 * LENGTH]
    # what gapes wider than any jaw is the space below a hat or a horn, or between the chin and the chest
    found = [m for m in (jaws(a.v, f, a.at[k]) for k in ahead) if m and m['open'] < 70 and (m['jaw'] > 0.99).any()]
    mouth = min(found, key=lambda m: torn_by(a.v, f, m), default=None)
    # a lip, a tongue or half a trunk is no jaw: the skin around it tears when it opens
    if not mouth or torn_by(a.v, f, mouth) > 0.01:
        return None
    hinge, share, long = mouth['hinge'], mouth['jaw'], length(mouth)
    a.v = mouth['shut']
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

def move(folder, way):
    f, d = np.load(folder / 'body.npz')['f'], np.load(folder / 'bones.npz')
    a = Anatomy(d['v'], d['joints'], d['parents'].tolist(), d['skin'], d['feet'].tolist(), d['sockets'].tolist())
    print('found', a)
    if way == 'walks' and len(a.legs) < 2:
        raise Reject('No legs stand apart on this mesh')
    jaw = give_jaw(a, f)
    print('jaw', jaw is not None)
    mover = Mover(a, way, jaw)
    clips = mover.deliver()
    bpy.ops.wm.open_mainfile(filepath=str(folder / 'body.blend'))
    bpy.data.objects['Creature'].data.vertices.foreach_set('co', a.v.astype(np.float32).ravel())
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'mouth.blend'))
    # joints that only follow another are no use in a game
    keep = [k for k in range(len(a.par)) if k not in mover.still]
    par = [next((keep.index(j) for j in a.path(k)[-2::-1] if j in keep), -1) for k in keep]
    bind = np.tile(np.eye(4), (len(keep), 1, 1))
    bind[:, :3, 3] = a.at[keep]
    label = names(a, jaw)
    rig = SimpleNamespace(names=[label[k] for k in keep], par=np.array(par), bind=bind, v=a.v, f=f, w=a.w[:, keep], legs=False)
    deliver(folder, rig, {name: (A[:, keep], P, speed, 1000 * miss) for name, (A, P, speed, miss, _) in clips.items()}, [name for name, clip in clips.items() if clip[4]])

if __name__ == '__main__':
    what, *args = sys.argv[sys.argv.index('--') + 1:]
    folder = Path(args[what == 'read'])
    try:
        read(args[0], folder) if what == 'read' else move(folder, args[1])
    except Reject as reason:
        (folder / 'reject.txt').write_text(str(reason))
