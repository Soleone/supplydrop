"""Rig and animate a swimmer that afloat.py laid out straight: blender -b -P swim.py -- folder shark|fish|dolphin|whale.
Its spine bends like that of a snake, from side to side or, in a dolphin or whale, up and down, and it has a fin at each side. Writes rigged.npz, one file per clip (M: joint
matrices, P: skin, per frame) and clips.json. Units: degrees, and body lengths for distances. It faces -Y, so its left is +X."""
import sys, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from afloat import FLUKES
from reptile import FPS, Rig, about, deliver, keyed, turn, unit
from weights import step
from wing import turn_about
SIDES = {'Left': 1, 'Right': -1}
# frames of one beat of the tail, how far each end of the body swings, how long the wave is, and how far it gets with a beat
BEATS = {
 'shark': {'Idle': dict(frames=72, head=2, tail=11, wave=1.25, far=0), 'Swim': dict(frames=32, head=5, tail=25, wave=1.15, far=.62), 'Dash': dict(frames=14, head=6, tail=34, wave=1.05, far=.70)},
 'fish': {'Idle': dict(frames=48, head=2, tail=14, wave=1.0, far=0), 'Swim': dict(frames=20, head=5, tail=30, wave=.95, far=.60), 'Dash': dict(frames=10, head=6, tail=38, wave=.90, far=.68)},
 'dolphin': {'Idle': dict(frames=60, head=2, tail=10, wave=1.6, far=0), 'Swim': dict(frames=26, head=5, tail=26, wave=1.5, far=.75), 'Dash': dict(frames=12, head=6, tail=34, wave=1.4, far=.85)},
 'whale': {'Idle': dict(frames=120, head=1.5, tail=9, wave=1.6, far=0), 'Swim': dict(frames=68, head=3, tail=22, wave=1.5, far=.65), 'Dash': dict(frames=36, head=5, tail=30, wave=1.4, far=.75)},
}
# how much longer a big one takes for the same move
SLOWER = {'whale': 1.9}
# move: (side, back, up); turn: (pitch, yaw, roll) of the whole body, pitch + is nose down; bend: how far the body curves to its
# left; arch: how far its tail hangs down; whip: how strongly the tail beats; beat: how many beats it has done; fins: (raised, swept back, front edge up).
CLIPS = {
 'Bite': dict(end=30, move={0:(0,0,0),8:(0,.05,-.01),14:(0,-.20,.02),19:(0,-.17,.01),30:(0,0,0)}, turn={0:(0,0,0),8:(6,0,0),13:(-10,0,0),17:(8,0,0),30:(0,0,0)}, head={0:(0,0),8:(4,0),13:(-16,0),16:(8,0),20:(2,0),30:(0,0)},
  jaw={0:0,7:6,13:42,16:2,20:4,30:0}, whip={0:.4,8:.5,14:1.3,20:.7,30:.4}, fins={0:(0,0,0),8:(6,-8,10),14:(-10,20,0),30:(0,0,0)}, beat={0:0,8:.3,16:1.3,30:2}),
 'Thrash': dict(end=48, move={0:(0,0,0),6:(0,-.08,.0),40:(0,-.05,0),48:(0,0,0)}, head={0:(0,0),6:(-8,0),10:(4,26),15:(4,-28),20:(4,28),25:(4,-28),30:(4,26),35:(4,-20),40:(2,8),48:(0,0)}, bend={0:0,10:-26,15:30,20:-30,25:30,30:-26,35:20,40:-8,48:0},
  turn={0:(0,0,0),10:(0,0,14),15:(0,0,-16),20:(0,0,16),25:(0,0,-16),30:(0,0,14),35:(0,0,-10),48:(0,0,0)}, jaw={0:0,5:36,8:9,36:9,41:22,48:0}, fins={0:(0,0,0),8:(-14,-10,10),36:(-14,-10,10),48:(0,0,0)}),
 'Ram': dict(end=40, move={0:(0,0,0),12:(0,.12,-.05),19:(0,-.30,.03),23:(0,-.24,.03),40:(0,0,0)}, turn={0:(0,0,0),12:(10,0,0),18:(-14,0,0),24:(-4,0,0),40:(0,0,0)}, head={0:(0,0),12:(-6,0),18:(12,0),21:(-10,0),40:(0,0)},
  whip={0:.4,10:.8,19:1.6,24:.5,40:.4}, beat={0:0,12:.5,20:2,40:3}, fins={0:(0,0,0),12:(10,-10,12),18:(-6,30,0),40:(0,0,0)}),
 'TailWhip': dict(end=36, turn={0:(0,0,0),10:(0,24,8),15:(0,-34,-12),20:(0,-22,-6),36:(0,0,0)}, bend={0:0,10:-52,15:60,20:42,36:0}, head={0:(0,0),10:(0,-10),15:(0,12),36:(0,0)}, whip={0:.4,6:0,26:0,36:.4}, fins={0:(0,0,0),10:(8,0,0),15:(-12,0,0),36:(0,0,0)}),
 'Threat': dict(end=60, turn={0:(0,0,0),14:(-14,0,0),46:(-14,0,0),60:(0,0,0)}, bend={0:0,14:24,30:-24,46:20,60:0}, head={0:(0,0),14:(-8,8),30:(-8,-8),46:(-8,6),60:(0,0)}, jaw={0:0,12:20,24:28,36:18,46:26,60:0}, fins={0:(0,0,0),12:(-24,-6,16),46:(-24,-6,16),60:(0,0,0)}, beat={0:0,60:1}),
 'Eat': dict(end=72, turn={0:(0,0,0),14:(26,0,0),58:(26,0,0),72:(0,0,0)}, move={0:(0,0,0),14:(0,-.02,-.02),24:(0,-.06,-.04),30:(0,-.02,-.02),42:(0,-.06,-.04),50:(0,-.02,-.02),72:(0,0,0)}, head={0:(0,0),22:(6,0),28:(0,8),40:(6,0),48:(0,-8),72:(0,0)}, jaw={0:0,16:2,22:26,26:3,32:12,36:3,42:26,46:3,52:12,56:2,72:0}, beat={0:0,72:2}),
 'Hit': dict(end=20, move={0:(0,0,0),3:(.03,.06,.01),20:(0,0,0)}, turn={0:(0,0,0),3:(-4,-12,14),10:(2,3,-5),20:(0,0,0)}, bend={0:0,3:36,9:-14,20:0}, head={0:(0,0),3:(-10,-12),20:(0,0)}, jaw={0:0,3:24,10:6,20:0}, fins={0:(0,0,0),3:(20,-14,0),20:(0,0,0)}),
 'Death': dict(end=84, move={0:(0,0,0),6:(.02,.04,.02),30:(.02,.02,.03),84:(.02,.02,-.02)}, turn={0:(0,0,0),6:(-10,-10,-20),16:(6,8,24),40:(4,0,120),58:(-3,0,176),70:(-5,0,184),84:(-5,0,180)}, bend={0:0,6:-42,13:40,20:-30,28:18,44:-10,84:-8},
  head={0:(0,0),6:(-10,-10),16:(4,8),40:(0,0),84:(4,0)}, jaw={0:0,6:32,16:10,24:24,44:14,84:18}, whip={0:.4,6:1,20:.8,40:.1,50:0,84:0}, beat={0:0,20:2,50:2.6,84:2.6}, fins={0:(0,0,0),6:(16,0,0),16:(-14,0,0),50:(14,12,0),84:(18,14,0)}),
}
# what one with flukes does instead or as well
FLUKED = {
 'TailWhip': dict(end=36, turn={0:(0,0,0),10:(16,0,0),15:(-14,0,0),20:(-8,0,0),36:(0,0,0)}, arch={0:0,10:-62,15:58,20:36,36:0}, whip={0:.4,6:0,26:0,36:.4}, fins={0:(0,0,0),10:(12,0,0),15:(-14,0,0),36:(0,0,0)}),
 'Leap': dict(end=54, move={0:(0,0,0),9:(0,.04,-.12),18:(0,-.05,.35),27:(0,-.08,.62),36:(0,-.05,.35),45:(0,.02,-.10),54:(0,0,0)}, turn={0:(0,0,0),9:(-34,0,0),18:(-44,0,0),27:(4,0,0),36:(46,0,0),43:(30,0,0),54:(0,0,0)},
  arch={0:0,9:-24,18:-10,27:52,36:34,45:-14,54:0}, whip={0:.4,6:1.4,14:.8,20:0,38:0,54:.4}, fins={0:(0,0,0),9:(-10,24,0),27:(8,20,0),40:(-6,24,0),54:(0,0,0)}, jaw={0:0,20:0,27:10,34:0,54:0}, beat={0:0,14:1.5,40:1.8,54:2}),
}
# a wide curve to one side, for as long as it lasts
TURNS = {'SwimLeft': 1, 'SwimRight': -1}

class Swimmer(Rig):

    def __init__(self, folder, kind):
        super().__init__(np.load(folder / 'spine.npz'), np.load(folder / 'mouth.npz'), kind)
        self.flukes = kind in FLUKES
        d = np.load(folder / 'spine.npz')
        self.fins = {}
        found = {s: self.fin(d, sign) for s, sign in SIDES.items()}
        if not any(found.values()):
            raise ValueError('No fins stand out at the sides of this mesh')
        for s, sign in SIDES.items():
            other = found['Right' if s == 'Left' else 'Left']
            # one it has on the other side only gets bones all the same
            base, end, share, bent = found[s] or (other[0] * [-1, 1, 1], other[1] * [-1, 1, 1], np.zeros(len(self.v)), 0)
            hold = 1 + int(np.clip(np.searchsorted(self.spine.y, base[1]) - 1, 0, self.count - 1))
            first = self.fins[s] = len(self.names)
            self.names += [s + 'Fin', s + 'FinTip']
            self.par += [hold, first]
            way = unit(end - base)
            for at in (base, (base + end) / 2):
                m = np.eye(4)
                x = unit(np.cross(way, [0, 0, 1.0]))
                m[:3, :3], m[:3, 3] = np.stack([x, way, np.cross(x, way)], -1), at
                self.bind = np.concatenate([self.bind, m[None]])
            self.w = np.c_[self.w * (1 - share[:, None]), share * (1 - bent), share * bent]
            top = np.argsort(self.w, 1)[:, :-4]
            np.put_along_axis(self.w, top, 0, 1)
            self.w /= self.w.sum(1, keepdims=True)

    def fin(self, d, sign):
        """The fin at one side behind the head: where it starts and ends, and how much of the skin is held by it and by its outer half."""
        v = self.v
        out = sign * v[:, 0] - 1.15 * np.interp(v[:, 1], d['y'], d['half'])
        L = self.spine.length
        on = (out > 0.02 * L) & (v[:, 1] > d['head'][1] - 0.08 * L) & (v[:, 1] < 0.12 * L)
        if out[on].max(initial=0) < 0.05 * L:
            return None
        reach = out[on].max()
        near = on & (out < 0.35 * reach)
        base, end = v[near if near.any() else on].mean(0), v[on][out[on].argmax()]
        first, last = v[on, 1].min(), v[on, 1].max()
        beside = step((v[:, 1] - first) / (0.03 * L) + 1) * step((last - v[:, 1]) / (0.03 * L) + 1)
        share = step(out / (0.3 * reach)) * beside
        along = (v - base) @ (end - base) / ((end - base) @ (end - base))
        return base, end, share, step((along - 0.3) / 0.4)

def pose(rig, c, beat, wave):
    """wave: a row of BEATS; beat: how many of them it has done."""
    sp = rig.spine

    def swing(s):
        reach = wave['head'] + (wave['tail'] - wave['head']) * s ** 1.3
        return c['whip'] * reach * np.sin(2 * np.pi * (s / wave['wave'] - beat))
    j = sp.joints(lambda s: c['bend'] * (s - 0.35) + (0 if rig.flukes else swing(s)), lambda s: c['arch'] * (s - 0.35) + (swing(s) if rig.flukes else 0), 0.35)
    X = sp.moved(j)
    centre = np.array([0, np.interp(0.35, sp.at, sp.rest[:, 1]), np.interp(0.35, sp.at, sp.mid)])
    X = about(centre, turn(*c['turn'])) @ X
    X[:, :3, 3] += np.array(c['move']) * sp.length
    A = rig.finish(X, c['jaw'], c['head'])
    raised, swept, tipped = c['fins']
    for s, sign in SIDES.items():
        b = rig.fins[s]
        # they balance: the one inside a turn goes down
        lift = raised + 4 * np.sin(2 * np.pi * beat) - sign * 0.25 * c['bend']
        base, out = rig.bind[b, :3, 3], rig.bind[b, :3, 1]
        around = lambda axis, deg: turn_about(axis, np.radians(deg))
        R = around([0, 0, 1.0], sign * swept) @ around([0, 1.0, 0], -sign * lift) @ around(out, -sign * tipped)
        A[b] = A[rig.par[b]] @ about(base, R)
        A[b + 1] = A[b] @ about(rig.bind[b + 1, :3, 3], around([0, 1.0, 0], -sign * 0.5 * (raised + 7 * np.sin(2 * np.pi * (beat - 0.15)))))
    return A, rig.skin(A)

def main(folder, kind):
    try:
        rig = Swimmer(folder, kind)
    except ValueError as reason:
        (folder / 'reject.txt').write_text(str(reason))
        return
    still = dict(move=(0.0, 0, 0), turn=(0.0, 0, 0), bend=0.0, arch=0.0, whip=0.4, beat=0.0, head=(0.0, 0), jaw=0.0, fins=(0.0, 0, 0))
    calm, swim = (BEATS[kind][name] for name in ('Idle', 'Swim'))
    clips = {}
    def loop(name, wave, **held):
        n = wave['frames']
        frames = [pose(rig, dict(still, whip=1, **held), i / n, wave) for i in range(n + 1)]
        clips[name] = (*zip(*frames), wave['far'] * rig.spine.length * FPS / n, 0)
    for name, wave in BEATS[kind].items():
        loop(name, wave, **({'fins': (0, 26, 0)} if name == 'Dash' else {}))
    for name, side in TURNS.items():
        loop(name, swim, bend=62 * side, turn=(0, 0, -22 * side), head=(0, 10 * side))
    # one-shots start and end in the first frame of Idle
    calm = dict(calm, head=calm['head'] / still['whip'], tail=calm['tail'] / still['whip'])
    slower = SLOWER.get(kind, 1)
    for name, c in (CLIPS | (FLUKED if rig.flukes else {})).items():
        c = {k: {round(at * slower): x for at, x in row.items()} for k, row in c.items() if k != 'end'} | {'end': round(c['end'] * slower)}
        clips[name] = (*zip(*(pose(rig, k, k['beat'], calm) for k in keyed(c, still, c['end'] + 1))), 0, 0)
    deliver(folder, rig, clips, ('Idle', 'Swim', 'Dash', 'Eat', *TURNS))

if __name__ == '__main__':
    folder, kind = sys.argv[sys.argv.index('--') + 1:]
    main(Path(folder), kind)
