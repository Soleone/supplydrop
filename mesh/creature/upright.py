"""Gives the lower half of a satyr or minotaur, which waist.py cut off, a rig and its clips. human.py puts the rest back on top.
blender -b -P upright.py -- in.blend folder satyr|minotaur. Writes shape.blend, rigged.npz, one file per clip and clips.json, or reject.txt.
Units as in runner.py. It faces -Y, so its left is +X."""
import sys, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from biped import SIDES, Biped
from body import load, save
from fit import surface_points
from insect import CELL
from reptile import keyed
from runner import REST, gait
from straighten import Reject, flood
from two_legs import find_leg, leg_joints, matched, measure_legs, measure_tail, pieces_of

GAITS = {
 'satyr': {'Walk': dict(frames=26, duty=.62, reach=.70, lift=.17, tuck=40, bob=.018, sway=.03, swing=7, crouch=.03, head=0),
           'Run': dict(frames=16, duty=.38, reach=.85, lift=.30, tuck=65, bob=-.045, sway=.015, swing=9, crouch=.07, head=0)},
 'minotaur': {'Walk': dict(frames=32, duty=.64, reach=.68, lift=.14, tuck=35, bob=.022, sway=.05, swing=8, crouch=.03, head=0),
              'Run': dict(frames=20, duty=.42, reach=.85, lift=.26, tuck=60, bob=-.045, sway=.025, swing=9, crouch=.07, head=0),
              'Charge': dict(frames=18, duty=.40, reach=.88, lift=.28, tuck=65, bob=-.05, sway=.02, swing=9, crouch=.12, head=0)},
}
# One foot steps forward with the blow and back again.
LUNGE = {0:(0,0,0,0),6:(0,0,0,0),10:(0,-.22,.12,12),13:(0,-.42,0,0),21:(0,-.42,0,0),26:(0,-.18,.10,15),31:(0,0,0,0)}
CLIPS = {
 'Slash': dict(end=36, move={0:(0,0,0),9:(0,.06,-.06),13:(0,-.20,-.09),18:(0,-.19,-.08),36:(0,0,0)}, turn={0:(0,0,0),9:(-3,-10,0),13:(8,12,0),18:(7,13,0),36:(0,0,0)}, tail={0:(0,0),9:(6,12),15:(-6,-18),36:(0,0)}, Right=LUNGE),
 'Thrust': dict(end=32, move={0:(0,0,0),9:(0,.08,-.07),13:(0,-.24,-.11),17:(0,-.23,-.10),32:(0,0,0)}, turn={0:(0,0,0),9:(-2,-14,0),13:(10,8,0),17:(9,8,0),32:(0,0,0)}, tail={0:(0,0),9:(8,8),14:(-10,-8),32:(0,0)}, Right=LUNGE),
 'Shoot': dict(end=56, move={0:(0,0,0),12:(0,.02,-.05),41:(0,.03,-.06),44:(0,.05,-.05),56:(0,0,0)}, turn={0:(0,0,0),12:(0,-14,0),41:(0,-15,0),56:(0,0,0)}, tail={0:(0,0),20:(0,8),38:(0,-6),46:(-8,0),56:(0,0)},
  Left={0:(0,0,0,0),5:(0,-.10,.08,10),10:(.06,-.20,0,0),46:(.06,-.20,0,0),51:(.03,-.10,.07,10),55:(0,0,0,0),56:(0,0,0,0)}),
 'Throw': dict(end=36, move={0:(0,0,0),11:(0,.12,-.07),15:(0,-.22,-.08),20:(0,-.21,-.08),36:(0,0,0)}, turn={0:(0,0,0),11:(-9,-12,0),15:(12,10,0),20:(10,10,0),36:(0,0,0)}, tail={0:(0,0),11:(12,8),16:(-14,-10),36:(0,0)},
  Left={0:(0,0,0,0),5:(0,0,0,0),10:(0,-.22,.20,8),14:(0,-.44,0,0),22:(0,-.44,0,0),27:(0,-.18,.10,15),32:(0,0,0,0),36:(0,0,0,0)}),
 'Cast': dict(end=52, move={0:(0,0,0),14:(0,.03,-.10),24:(0,.05,-.08),29:(0,-.10,-.08),38:(0,-.08,-.06),52:(0,0,0)}, turn={0:(0,0,0),14:(-3,0,0),24:(-6,0,0),29:(7,0,0),52:(0,0,0)}, tail={0:(0,0),20:(12,0),30:(-12,0),52:(0,0)}),
 'Threat': dict(end=60, move={0:(0,0,0),8:(0,-.03,-.12),16:(0,.04,-.04),44:(0,.04,-.04),60:(0,0,0)}, turn={0:(0,0,0),8:(8,0,0),16:(-6,0,0),44:(-6,0,0),60:(0,0,0)}, tail={0:(0,0),16:(12,0),26:(8,18),36:(8,-18),46:(6,0),60:(0,0)},
  Right={0:(0,0,0,0),9:(0,0,0,0),13:(.05,-.06,.18,10),17:(.12,-.04,0,0),48:(.12,-.04,0,0),52:(.06,-.02,.07,10),56:(0,0,0,0),60:(0,0,0,0)}),
 'Hit': dict(end=18, move={0:(0,0,0),3:(.03,.12,-.08),8:(.01,.06,-.04),18:(0,0,0)}, turn={0:(0,0,0),3:(-6,10,4),8:(2,-3,-1),18:(0,0,0)}, tail={0:(0,0),4:(12,-16),10:(-4,8),18:(0,0)}),
 'Kick': dict(end=32, move={0:(0,0,0),6:(.10,.03,-.05),14:(.12,.02,.0),19:(.12,.04,-.02),32:(0,0,0)}, turn={0:(0,0,0),6:(4,4,3),13:(-14,-6,5),17:(-11,-7,4),32:(0,0,0)}, tail={0:(0,0),13:(-10,10),20:(4,4),32:(0,0)},
  Right={0:(0,0,0,0),3:(0,.08,.04,20),8:(-.05,-.02,.44,30),13:(-.05,-.72,.60,-35),16:(-.05,-.74,.50,-10),22:(-.02,-.30,.22,10),28:(0,0,0,0),32:(0,0,0,0)}),
 'Leap': dict(end=44, move={0:(0,0,0),10:(0,.06,-.19),14:(0,-.05,.10),20:(0,-.30,.52),27:(0,-.24,.06),30:(0,-.18,-.18),44:(0,0,0)}, turn={0:(0,0,0),10:(14,0,0),15:(6,0,0),20:(-4,0,0),27:(6,0,0),31:(12,0,0),44:(0,0,0)}, tail={0:(0,0),10:(14,0),18:(-16,0),30:(16,0),44:(0,0)},
  air={0:0,11:0,14:1,25:1,28:0,44:0}, leg={0:(.05,.9,0),13:(.20,.95,0),19:(-.12,.66,.04),24:(-.18,.82,.02),28:(0,.9,0),44:(0,.9,0)}, toe={0:0,13:50,18:10,23:10,28:0,44:0}),
 # it staggers, its knees give way and it falls on its side
 'Death': dict(end=60, move={0:(0,0,0),5:(-.02,.10,-.04),14:(.08,.06,-.20),23:(.30,.02,-.80),27:(.32,.02,-.76),32:(.33,.02,-.80),60:(.33,.02,-.80)}, turn={0:(0,0,0),5:(-8,-6,-4),14:(10,6,16),23:(4,10,82),27:(2,10,78),32:(2,10,82),60:(2,10,82)}, tail={0:(0,0),5:(16,14),14:(-8,-14),24:(6,20),60:(0,20)},
  air={0:0,14:0,23:1,60:1}, leg={0:(0,.9,0),18:(-.05,.85,0),24:(-.18,.72,.04),34:(-.10,.80,.0),60:(-.08,.82,0)}, toe={0:0,14:0,24:20,36:40,60:42}, kick={0:0,16:0,24:.14,60:.12}, limp={0:0,18:0,30:1,60:1}),
}
STOMP = dict(end=44, move={0:(0,0,0),10:(.14,.04,.0),18:(.15,.03,.02),22:(.02,-.08,-.14),27:(0,-.05,-.08),44:(0,0,0)}, turn={0:(0,0,0),10:(-6,3,5),18:(-9,4,6),22:(12,-2,-2),28:(6,0,0),44:(0,0,0)}, tail={0:(0,0),18:(10,8),23:(-12,0),44:(0,0)},
 Right={0:(0,0,0,0),4:(0,.03,.03,10),12:(-.02,-.10,.42,20),18:(0,-.24,.50,-8),22:(0,-.22,0,0),34:(0,-.22,0,0),37:(0,-.10,.07,10),41:(0,0,0,0),44:(0,0,0,0)})
# head down, forward, and up with the horns
GORE = dict(end=40, move={0:(0,0,0),11:(0,.16,-.18),16:(0,-.28,-.20),20:(0,-.26,-.05),26:(0,-.24,-.05),40:(0,0,0)}, turn={0:(0,0,0),11:(12,0,0),16:(20,0,0),20:(-6,4,0),26:(-4,3,0),40:(0,0,0)}, tail={0:(0,0),11:(-8,0),17:(14,0),24:(-8,0),40:(0,0)},
 Left={0:(0,0,0,0),9:(0,0,0,0),13:(0,-.26,.12,10),16:(0,-.46,0,0),26:(0,-.46,0,0),31:(0,-.2,.10,15),36:(0,0,0,0),40:(0,0,0,0)})
OWN = {'satyr': {}, 'minotaur': {'Stomp': STOMP, 'Gore': GORE}}
LOOPS = ('Idle', 'Walk', 'Run', 'Charge')


def find_parts(v, f):
    """Its two legs, and a tail if it has one."""
    q = surface_points(v, f, 60000)
    legs = {side: leg_joints(*leg) for side, leg in zip(SIDES, matched(find_leg(q, 1), find_leg(q, -1)))}
    hip = np.mean([j[0] for j, _ in legs.values()], 0)
    whole = np.ones(len(q), bool)
    # the tip of the tail is what lies farthest from the waist, behind it and clear of both legs
    cells, inv = pieces_of(q)
    clear = np.min([np.linalg.norm(q[:, None] - np.linspace(a, b, 12), axis=2).min(1) for j, _ in legs.values() for a, b in zip(j, j[1:])], 0)
    down = flood(cells, inv[(abs(q[:, :2] - hip[:2]).sum(1) - q[:, 2]).argmin()])[inv] * CELL
    behind = np.flatnonzero((q[:, 1] > hip[1] + 0.12) & (clear > 0.1) & np.isfinite(down))
    if len(behind) > 20:
        tail = measure_tail(q, whole, hip, flood(cells, inv[behind[down[behind].argmax()]])[inv] * CELL)
    else:
        tail = dict(tail=np.zeros(1), tail_joints=hip[None], tail_wide=np.ones(1), rear=np.full(len(q), 9.0))
    print('hip', hip.round(3), 'tail', tail['tail'].round(2), 'legs', {s: j.round(3).tolist() for s, (j, _) in legs.items()})
    return dict(p=q, **tail, **measure_legs(q, whole, legs))


class Upright(Biped):

    def __init__(self, folder):
        super().__init__(folder)
        self.long = np.mean([self.leg_long(j) for j in self.legs.values()])
        self.skeleton(self.hip * [0, 1, 1])
        self.bind = np.array(self.binds)
        self.weigh()
        self.regions([1])


def animate(rig, kind):
    b = 2 * np.pi * np.arange(97) / 96
    clips = {'Idle': rig.clip([dict(REST, move=(0.025 * np.sin(x), 0, 0.008 * np.sin(2 * x) - 0.02), turn=(0.8 * np.sin(2 * x), 1.2 * np.sin(x - 0.5), 1.2 * np.sin(x)), tail=(3 * np.sin(2 * x), 12 * np.sin(x - 0.4))) for x in b], True)}
    for name, G in GAITS[kind].items():
        clips[name] = rig.longest_stride(G, lambda t: gait(G, t))
    for name, c in {**CLIPS, **OWN[kind]}.items():
        clips[name] = rig.clip(keyed(c, REST, c['end'] + 1))
    return clips


if __name__ == '__main__':
    src, folder, kind = sys.argv[sys.argv.index('--') + 1:]
    folder = Path(folder)
    try:
        body, v, f = load(src)
        np.savez(folder / 'parts.npz', **find_parts(v, f))
    except Reject as reason:
        (folder / 'reject.txt').write_text(str(reason))
    else:
        save(body, v, folder / 'shape.blend')
        np.savez(folder / 'shape.npz', v=v, f=f)
        rig = Upright(folder)
        rig.write(folder, animate(rig, kind), LOOPS, slice(None))
