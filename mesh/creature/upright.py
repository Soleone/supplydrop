"""Gives the lower half of a satyr, minotaur or werewolf, which waist.py cut off, a rig and its clips. human.py puts the rest back on top.
blender -b -P upright.py -- in.blend folder satyr|minotaur|werewolf [wings]. Writes shape.blend, rigged.npz, one file per clip and clips.json, or reject.txt.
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
 'werewolf': {'Walk': dict(frames=30, duty=.62, reach=.74, lift=.17, tuck=45, bob=.02, sway=.04, swing=9, crouch=.08, head=0),
              'Run': dict(frames=16, duty=.36, reach=.90, lift=.32, tuck=70, bob=-.05, sway=.015, swing=11, crouch=.12, head=0)},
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
# one claw with a step, then the other
SWIPE = dict(end=46, move={0:(0,0,0),8:(0,.06,-.07),12:(0,-.20,-.10),18:(0,-.20,-.09),24:(0,-.27,-.11),29:(0,-.25,-.09),46:(0,0,0)}, turn={0:(0,0,0),8:(-2,-12,0),12:(8,14,0),18:(5,16,0),24:(10,-14,0),29:(8,-13,0),46:(0,0,0)}, tail={0:(0,0),8:(6,14),14:(-6,-20),25:(-4,20),34:(4,-6),46:(0,0)},
 Right={0:(0,0,0,0),5:(0,0,0,0),9:(0,-.22,.12,12),12:(0,-.42,0,0),30:(0,-.42,0,0),36:(0,-.18,.10,15),41:(0,0,0,0),46:(0,0,0,0)})
SNAP = dict(end=34, move={0:(0,0,0),9:(0,.10,-.10),13:(0,-.26,-.13),18:(0,-.25,-.11),34:(0,0,0)}, turn={0:(0,0,0),9:(-4,0,0),13:(16,0,0),18:(12,-4,0),34:(0,0,0)}, tail={0:(0,0),9:(12,0),14:(-14,0),21:(-6,10),34:(0,0)},
 Left={0:(0,0,0,0),6:(0,0,0,0),10:(0,-.24,.12,10),13:(0,-.44,0,0),21:(0,-.44,0,0),26:(0,-.2,.10,15),30:(0,0,0,0),34:(0,0,0,0)})
HOWL = dict(end=90, move={0:(0,0,0),12:(0,-.02,-.12),26:(0,.05,-.02),70:(0,.05,-.02),90:(0,0,0)}, turn={0:(0,0,0),12:(10,0,0),26:(-5,0,0),70:(-5,0,0),90:(0,0,0)}, tail={0:(0,0),14:(-8,0),28:(14,0),44:(12,8),60:(12,-8),72:(8,0),90:(0,0)})
OWN = {'satyr': {}, 'minotaur': {'Stomp': STOMP, 'Gore': GORE}, 'werewolf': {'Swipe': SWIPE, 'Bite': SNAP, 'Howl': HOWL}}
LOOPS = ('Idle', 'Walk', 'Run', 'Charge', 'Hover', 'Fly', 'Glide')
# With wings, which soar.py adds. wing: (up, back, front edge up, folded: 1 is closed), where up is away from its back; flap: how
# far they beat. How high it flies, in legs, and how many frames one beat takes.
FLY, BEAT = 1.0, 24
above = lambda z: FLY + z
SHUT, OPEN = (50, 0, 0, 1), (22, 2, 6, 0)
STAND = dict(REST, wing=SHUT, flap=0.0)
FLOAT = dict(STAND, move=(0.0, 0, FLY), turn=(12.0, 0, 0), tail=(-8.0, 0), air=1.0, leg=(.10, .88, .03), toe=50.0, wing=OPEN, flap=38.0)
SOAR = dict(FLOAT, turn=(66.0, 0, 0), tail=(10.0, 0), leg=(.10, .95, .02), toe=70.0, wing=(8, 4, 2, 0), flap=34.0)
AIR = {
 'TakeOff': (48, FLOAT, dict(move={0:(0,0,0),10:(0,.04,-.26),15:(0,-.02,.16),26:(0,0,.70),38:(0,0,above(.06)),48:(0,0,FLY)}, turn={0:(0,0,0),10:(20,0,0),15:(2,0,0),30:(6,0,0),48:(12,0,0)}, tail={0:(0,0),10:(12,0),18:(-20,0),48:(-8,0)}, air={0:0,11:0,15:1,48:1},
   leg={0:(0,.9,0),11:(0,.9,0),16:(.06,.99,0),28:(.20,.80,.03),48:(.10,.88,.03)}, toe={0:0,11:0,16:60,48:50}, wing={0:SHUT,9:(46,0,14,.1),12:(42,2,10,0),48:OPEN}, flap={0:0,9:0,13:44,26:48,48:38})),
 'Hover': (96, FLOAT, dict(move={0:(0,0,FLY),24:(.05,.02,above(.03)),48:(0,0,above(-.02)),72:(-.05,-.02,above(.03)),96:(0,0,FLY)}, turn={0:(12,0,0),24:(14,4,5),48:(10,0,0),72:(14,-4,-5),96:(12,0,0)}, tail={0:(-8,0),30:(-4,12),54:(-10,0),78:(-4,-12),96:(-8,0)},
   leg={0:(.10,.88,.03),30:(.16,.82,.03),60:(.06,.90,.03),96:(.10,.88,.03)})),
 'Fly': (96, SOAR, dict(move={0:(0,0,FLY),24:(.04,0,above(.02)),48:(0,0,FLY),72:(-.04,0,above(.02)),96:(0,0,FLY)}, turn={0:(66,0,0),24:(68,0,9),48:(65,0,0),72:(68,0,-9),96:(66,0,0)}, tail={0:(10,0),30:(8,10),54:(12,0),78:(8,-10),96:(10,0)})),
 'Glide': (72, dict(SOAR, flap=0.0, wing=(5, 6, 2, 0)), dict(move={0:(0,0,FLY),18:(.04,0,above(.03)),36:(0,0,FLY),54:(-.04,0,above(.03)),72:(0,0,FLY)}, turn={0:(72,0,0),18:(73,0,12),36:(72,0,0),54:(73,0,-12),72:(72,0,0)}, tail={0:(10,0),22:(8,12),40:(12,0),58:(8,-12),72:(10,0)})),
 # it draws back, dives, strikes and climbs again
 'Swoop': (48, FLOAT, dict(move={0:(0,0,FLY),11:(0,.34,above(.30)),18:(0,-.46,above(-.34)),23:(0,-.52,above(-.32)),34:(0,-.1,above(.14)),48:(0,0,FLY)}, turn={0:(12,0,0),11:(-10,-14,0),17:(52,12,0),23:(46,14,0),35:(6,0,0),48:(12,0,0)}, tail={0:(-8,0),11:(16,0),19:(-14,0),34:(8,0),48:(-8,0)},
   leg={0:(.10,.88,.03),11:(-.10,.66,.05),18:(.24,.90,.04),34:(.02,.80,.03),48:(.10,.88,.03)}, wing={0:OPEN,11:(34,0,16,0),18:(28,16,4,.3),24:(20,6,10,.05),34:(24,2,14,0),48:OPEN}, flap={0:38,10:26,17:6,23:20,34:48,48:38})),
 'Land': (48, FLOAT, dict(move={0:(0,0,FLY),16:(0,0,.38),25:(0,0,0),30:(0,.02,-.22),38:(0,0,.01),48:(0,0,0)}, turn={0:(12,0,0),16:(-6,0,0),25:(4,0,0),31:(18,0,0),48:(0,0,0)}, tail={0:(-8,0),16:(-16,0),30:(12,0),48:(0,0)}, air={0:1,20:1,25:0,48:0},
   leg={0:(.10,.88,.03),16:(-.10,.92,.03),25:(0,.9,0),48:(0,.9,0)}, toe={0:50,16:10,25:0,48:0}, wing={0:OPEN,18:(12,2,20,0),27:(34,2,14,.05),36:(40,0,0,.5),46:SHUT,48:SHUT}, flap={0:38,14:46,23:26,29:0,48:0})),
}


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


def animate(rig, kind, winged):
    b = 2 * np.pi * np.arange(97) / 96
    clips = {'Idle': rig.clip([dict(REST, move=(0.025 * np.sin(x), 0, 0.008 * np.sin(2 * x) - 0.02), turn=(0.8 * np.sin(2 * x), 1.2 * np.sin(x - 0.5), 1.2 * np.sin(x)), tail=(3 * np.sin(2 * x), 12 * np.sin(x - 0.4))) for x in b], True)}
    for name, G in GAITS[kind].items():
        clips[name] = rig.longest_stride(G, lambda t: gait(G, t))
    for name, c in {**CLIPS, **OWN[kind]}.items():
        clips[name] = rig.clip(keyed(c, REST, c['end'] + 1))
    for name, (end, still, c) in AIR.items() if winged else ():
        clips[name] = rig.clip([buoyed(p, 2 * np.pi * f / BEAT) for f, p in enumerate(keyed(c, still, end + 1))], name in LOOPS)
    return clips


def buoyed(p, beat):
    """Every beat of the wings lifts it, and goes through the rest of its body a little later."""
    much = p['air'] * p['flap'] / 40
    late = lambda by: much * np.sin(beat - by)
    (side, back, up), (pitch, *turns), (hang, down, out), (high, left) = (p[k] for k in ('move', 'turn', 'leg', 'tail'))
    return dict(p, move=(side, back, up - 0.06 * much * np.cos(beat)), turn=(pitch + 3 * late(0.4), *turns), leg=(hang + 0.07 * late(1.8), down + 0.05 * late(1.2), out),
        kick=0.06 * much * np.sin(beat / 2 + 0.6), tail=(high + 8 * late(2.0), left), toe=p['toe'] + 8 * late(2.4))


if __name__ == '__main__':
    src, folder, kind, *winged = sys.argv[sys.argv.index('--') + 1:]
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
        rig.write(folder, animate(rig, kind, winged), LOOPS, slice(None))
