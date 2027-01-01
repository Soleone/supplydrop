"""The grey figure a creature of any shape is painted over when words alone got its limbs wrong.
blender -b -P figure.py -- out.png '{"tubes": [{"mirrored": true, "points": [[x, y, z, radius], ...]}], "boxes": [{"mirrored": false, "center": [x, y, z], "size": [x, y, z], "tilt": 0}]}'"""
import json, math, sys
from pathlib import Path
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).parent))
import pose

LONG = 1.5


def main(out, plan):
    plan = json.loads(plan)
    clay = pose.studio()
    reach = [x + way * p[3] for t in plan['tubes'] for p in t['points'] for x in p[:3] for way in (-1, 1)]
    reach += [x + way * size / 2 for b in plan['boxes'] for x, size in zip(b['center'], b['size']) for way in (-1, 1)]
    scale = LONG / (max(reach) - min(reach))
    sides = lambda part: (1, -1) if part['mirrored'] else (1,)
    for tube in plan['tubes']:
        for side in sides(tube):
            # Each has a skin of its own, so legs beside each other don't melt together.
            soft = pose.soft(f'Tube{len(bpy.data.objects)}x', clay)
            pose.tube(*((side * x * scale, y * scale, z * scale, max(r * scale, .012)) for x, y, z, r in tube['points']), into=soft)
    for box in plan['boxes']:
        for side in sides(box):
            x, y, z = (c * scale for c in box['center'])
            # It tips about its lower back edge, like a lid on its hinge.
            turn = Matrix.Rotation(-math.radians(box['tilt']), 3, 'X')
            edge = Vector((side * x, y + box['size'][1] * scale / 2, z - box['size'][2] * scale / 2))
            bpy.ops.mesh.primitive_cube_add(size=1, location=edge + turn @ (Vector((side * x, y, z)) - edge), rotation=turn.to_euler())
            bpy.context.object.scale = [s * scale for s in box['size']]
            bpy.context.object.data.materials.append(clay)
    pose.render(out)


if __name__ == '__main__':
    main(*sys.argv[sys.argv.index('--') + 1:])
