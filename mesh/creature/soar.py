"""Gives a satyr, minotaur or werewolf new wings on its back, which waist.py took off, and lets them beat in the clips upright.py flies.
blender -b -P soar.py -- folder feathers|skin. Adds to mouth.blend, rigged.npz, the clips and clips.json."""
import bpy, json, sys, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from graft import Winged
from reptile import keyed
from upright import AIR, BEAT, SHUT, STAND
from wing import beat, turn_about
# What the wings do in the clips on the ground.
WINGS = {
 'Slash': {0:SHUT,9:(44,0,6,.7),13:(38,4,8,.5),20:(42,2,4,.6),36:SHUT}, 'Thrust': {0:SHUT,9:(44,0,6,.7),13:(38,6,6,.5),18:(42,4,4,.6),32:SHUT}, 'Throw': {0:SHUT,11:(40,0,6,.6),15:(36,6,8,.45),20:(42,2,4,.6),36:SHUT},
 'Shoot': {0:SHUT,12:(48,0,2,.85),41:(48,0,2,.85),45:(42,0,6,.7),56:SHUT}, 'Cast': {0:SHUT,14:(40,0,6,.5),24:(30,-4,16,.05),29:(18,8,4,0),38:(30,4,4,.3),52:SHUT},
 'Threat': {0:SHUT,8:(48,0,4,.8),16:(26,-6,18,0),24:(20,-4,16,.05),34:(28,-6,20,0),44:(22,-4,16,.05),60:SHUT}, 'Howl': {0:SHUT,14:(48,0,4,.85),28:(28,-4,16,.05),48:(22,-4,18,0),68:(28,-2,14,.1),90:SHUT},
 'Swipe': {0:SHUT,8:(44,0,6,.7),13:(34,4,10,.4),25:(36,4,10,.4),32:(42,0,4,.65),46:SHUT}, 'Bite': {0:SHUT,9:(42,0,4,.7),13:(32,6,10,.35),20:(36,4,8,.5),34:SHUT}, 'Gore': {0:SHUT,11:(44,4,0,.7),16:(36,8,4,.45),21:(28,-2,14,.2),40:SHUT},
 'Kick': {0:SHUT,6:(44,0,4,.7),13:(32,2,12,.35),18:(34,2,10,.4),32:SHUT}, 'Stomp': {0:SHUT,18:(30,-2,14,.3),23:(40,8,2,.55),44:SHUT}, 'Leap': {0:SHUT,10:(44,4,2,.6),16:(20,6,4,.05),22:(34,-4,16,0),29:(38,-2,14,.2),44:SHUT},
 'Hit': {0:SHUT,4:(34,-6,10,.45),10:(44,0,4,.75),18:SHUT}, 'Death': {0:SHUT,5:(34,-6,14,.3),14:(36,0,8,.4),23:(30,10,0,.35),60:(30,10,0,.35)},
}


class Soaring(Winged):
    # face down, its back is up like that of an animal
    lay = np.array([[1.0, 0, 0], [0, 0, -1], [0, 1, 0]])
    # its own arms have an upper arm and a hand too
    called = 'Wing'

    def bone(self, name):
        return list(self.old['names']).index(name)

    def ribs(self, own, shoulder):
        return self.bone('Chest')

    def beside(self, own):
        trunk = [self.bone(x) for x in ('Body', 'Waist', 'Chest', 'LeftThigh', 'RightThigh')]
        return np.flatnonzero(self.old['skin_w'][:, trunk].sum(1) > 0.8)

    def level(self, chest, open_):
        # upright, its wings beat down and forward, and level in the air straight down
        return turn_about((1, 0, 0), (45 - 28 * max(chest[2, 1], 0)) * open_)

    def back(self, own, bind):
        waist, chest, neck = (bind[self.bone(x), :3, 3] for x in ('Waist', 'Chest', 'Neck'))
        skin = own[self.beside(own)] - [neck[0], 0, 0]
        def behind(z, aside):
            """A point on its back at that height."""
            near = skin[(abs(skin[:, 2] - z) < 0.03) & (abs(abs(skin[:, 0]) - aside) < 0.025)]
            return np.array([aside, np.percentile(near[:, 1], 95), z])
        old = np.array([x.co for x in bpy.data.objects['Wings'].data.vertices]) - [neck[0], 0, 0]
        aside = abs(old[:, 0])
        root = np.median(old[aside < np.percentile(aside, 1) + 0.03, 2])
        shoulder = behind(np.clip(root, chest[2], 0.25 * chest[2] + 0.75 * neck[2]), 0.05)
        # the arm of the wing starts under the skin
        shoulder[1] -= 0.015
        long = np.percentile(np.linalg.norm(np.c_[aside, old[:, 1:]] - shoulder, axis=1), 99.5)
        # they are drawn short, so that the picture has room for hands with fingers
        print('old wings', long.round(3), 'shoulder', shoulder.round(3), 'their root', root.round(3))
        return neck[0], shoulder, behind(waist[2] + 0.3 * (chest[2] - waist[2]), 0.03), np.clip(1.4 * long, 0.85, 1.15)


def main(folder, kind):
    bpy.ops.wm.open_mainfile(filepath=str(folder / 'mouth.blend'))
    rig = Soaring(folder, kind)
    report = json.loads((folder / 'clips.json').read_text())
    done = {}
    for name in report:
        M = np.load(folder / f'{name}.npz')['M'].astype(float)
        end, still, c = AIR.get(name) or (len(M) - 1, STAND, dict(wing=WINGS[name]) if name in WINGS else {})
        poses = keyed(c, still, len(M))
        if name in ('Idle', 'Walk', 'Run', 'Charge'):
            # they give a little with every breath or step
            for f, p in enumerate(poses):
                p['wing'] = p['wing'] - np.array([0, 0, 0, 0.02 * (1 - np.cos(4 * np.pi * f / (len(M) - (name == 'Idle'))))])
        done[name] = (M, [beat(f / BEAT % 1, p['wing'], p['flap'])[0] for f, p in enumerate(poses)])
    rig.finish(folder, done, report)


if __name__ == '__main__':
    folder, kind = sys.argv[sys.argv.index('--') + 1:]
    main(Path(folder), kind)
