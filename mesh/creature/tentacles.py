"""Make a skinned creature without inferring arm ownership from a picture.
blender -b -P tentacles.py -- folder octopus 8 coral cups 2 1.4
"""
import json
import sys
from math import cos, pi, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parents[1]))
import contact_sheet
from tendril import SINGLE, arm, body, clips

folder, form, count, palette, detail, size, reach = sys.argv[sys.argv.index('--') + 1:]
folder = Path(folder)
count, size, reach = int(count), float(size), float(reach)
single = form in SINGLE
jelly = form == 'jellyfish'
monster = form == 'eldritch'
segments = 24 if single else 16
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24

# Geometry, weights and the pose at rest are built together. Adjacent arms never share bones.
vertices, weights, faces, slots = [], [], [], []
materials = []
colors = {
    'coral': ('b63839', 'f26a46', 'ffb684', 'ffddaf', '812533', 'ffbc3b'),
    'abyss': ('333160', '6553a2', 'aa77be', '8cf7db', '281938', '67ffe3'),
    'reef': ('106a74', '29a09b', '85debb', 'ffe699', '0a344d', 'ff9140'),
}
for name, color in zip(('Skin', 'Mottle', 'Belly', 'Rim', 'Shadow', 'Iris', 'Ink', 'Glint'),
                       (*colors[palette], '100e1d', 'fffcdf')):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    rgb = tuple((b / 255) ** 2.2 for b in bytes.fromhex(color))
    shader.inputs['Base Color'].default_value = (*rgb, 1)
    shader.inputs['Roughness'].default_value = .19 if name in ('Ink', 'Iris') else .41
    materials.append(mat)


def vertex(point, shares):
    vertices.append(tuple(point))
    weights.append(shares)
    return len(vertices) - 1


def face(indices, slot):
    faces.append(indices)
    slots.append(slot)


def join(a, b, slot):
    for i in range(len(a)):
        face((a[i-1], a[i], b[i], b[i-1]), slot(i) if callable(slot) else slot)


def lathe(center, axis, side, profile, shares, sides=12):
    """Closed rings around an axis. Profile entries give height, two radii and material."""
    across = axis.cross(side)
    previous = None
    for h, x, y, slot in profile:
        ring = [vertex(center + h * axis + x * cos(tau*i/sides) * side + y * sin(tau*i/sides) * across,
                       shares) for i in range(sides)]
        if previous:
            join(previous, ring, slot)
        else:
            face(ring[::-1], slot)
        previous = ring
    face(ring, slot)


def oval(center, radii, slot, sides=20):
    x, y, z = radii
    lathe(Vector(center), Vector((0, 0, 1)), Vector((1, 0, 0)),
          [(z * sin(a), x * cos(a), y * cos(a), slot) for a in np.linspace(-1.51, 1.51, 14)],
          {'Mantle': 1}, sides)


def crown():
    if jelly:
        profile = [(-.04,.10,3), (-.035,.29,2), (-.07,.37,3), (-.065,.41,1),
                   (.01,.39,0), (.10,.36,0), (.20,.29,1), (.26,.20,1), (.29,.12,2), (.30,.02,2)]
        lathe(Vector(), Vector((0,0,1)), Vector((1,0,0)), [(z,r,r,m) for z,r,m in profile],
              {'Mantle': 1}, 48)
        for i in range(16):
            a = tau * i / 16
            oval((.365*cos(a), .365*sin(a), -.05), (.048,.048,.047), 3, 10)
        return
    oval((0, 0, .085), (.286,.263,.212), 0, 40)
    if monster:
        for i in range(9):
            a = tau*i/9
            direction = Vector((.65*sin(a), -.65*cos(a), 1)).normalized()
            lathe(Vector((.17*sin(a), -.17*cos(a), .19)), direction, Vector((cos(a),sin(a),0)),
                  [(0,.074,.074,4), (.12,.042,.042,1), (.23 + .055*cos(3*a),.003,.003,3)], {'Mantle': 1})
    else:
        oval((0, .065, .282), (.254,.265,.286), 0, 40)
        # Short bands of paired spots over the mantle.
        for i in range(26):
            a, z = i*2.4, .34 + .20*i/26
            r = (1 - ((z-.282)/.286)**2)**.5
            d = .014 + .01*sin(i*4)
            oval((.25*r*sin(a), .065-.26*r*cos(a), z), (d,d,d), 1, 10)
    for x in ([0] if monster else [-.157,.157]):
        r = .142 if monster else .082
        y, z = (-.215,.12) if monster else (-.154,.198)
        oval((x,y,z), (1.32*r,r,1.29*r), 1)
        oval((x,y-.28*r,z), (1.12*r,r,1.06*r), 4)
        oval((x,y-.64*r,z), (r,.77*r,.91*r), 5, 32)
        oval((x,y-1.235*r,z), ((.20 if monster else .68)*r,.23*r,(.69 if monster else .18)*r), 6)
        oval((x-.26*r,y-1.34*r,z+.27*r), (.125*r,.095*r,.125*r), 7, 12)


def pose(move, t):
    lift, squeeze = body(form, move, t)
    base = Matrix.Translation((0, 0, lift))
    transforms = {'Root': Matrix.Identity(4), 'Crown': base}
    if not single:
        transforms['Mantle'] = base @ Matrix.Diagonal((squeeze, squeeze, squeeze**-2, 1))
    for i in range(count):
        a = tau*i/count
        radius = 0 if single else .24 if jelly else .151
        p = Vector((radius*sin(a), -radius*cos(a), lift))
        span = 1 if single else .89 + .12*cos(2.4*i)
        for j in range(segments + 1):
            yaw, pitch, roll, length = arm(form, i, count, j/segments, move, t, reach)
            # Local Y follows the tangent. A prescribed roll stays well defined through straight sections.
            q = Quaternion((0,0,1), yaw + pi) @ Quaternion((1,0,0), pitch) @ Quaternion((0,1,0), roll)
            # Uniform world scale avoids inherited shear. Spacing controls length independently of girth.
            transforms[f'Arm_{i}_{j}'] = Matrix.LocRotScale(p, q, (length**-.5,)*3)
            p += q @ Vector((0, span*length/segments, 0))
    return transforms


def appendage(i, bind):
    width = .077 if form == 'tail' else .105 if single else .031 if jelly else min(.086, .52/count)
    sides = 24 if single else 16
    previous = None
    for k in range(segments * 3 + 1):
        s = k / (segments * 3)
        j = min(k // 3, segments - 1)
        f = k / 3 - j
        lo, hi = f'Arm_{i}_{j}', f'Arm_{i}_{j+1}'
        shares = {lo: 1-f, hi: f}
        frame = bind[lo].lerp(bind[hi], f)
        center = frame.translation
        side, tangent, up = frame.to_3x3().col
        r = width * (.055 + .945 * (1-s)**.78) * (1 + .025*sin(75*s))
        ring = [vertex(center + side*(r*cos(a)) - up*(r*sin(a)), shares)
                for a in (tau*n/sides for n in range(sides))]
        if previous:
            def skin(n):
                u = sin(tau*(n-.5)/sides)
                if u > .58:
                    return 2
                return 1 if u > .34 else 0
            join(previous, ring, skin)
        else:
            face(ring[::-1], 0)
        previous = ring
        if not jelly and detail == 'cups' and k % 4 == 2 and .13 < s < .89:
            out = .8*up + (.6 if k % 8 == 2 else -.6)*side
            lathe(center + .9*r*out, out, tangent,
                  [(0,.31*r,.24*r,1), (.11*r,.24*r,.19*r,1), (.14*r,.1*r,.08*r,1)], shares, 8)
        if detail == 'smooth' or s < (.05 if single else .3 if monster else .13) or s > .91:
            continue
        if detail == 'cups' and k % (4 if single else 3) == 0:
            for sign in (-1, 1):
                out = -.89*up + sign*.456*side
                lathe(center + .83*r*out, out, tangent,
                      [(h*r,w*r,w*r,m) for h,w,m in ((0,.32,2),(.24,.375,2),(.32,.33,3),
                        (.34,.24,3),(.22,.16,4))], shares, 10)
        if detail == 'barbs' and k % 3 == 0:
            out = (.92*up - .4*tangent).normalized()
            lathe(center + .69*r*up, out, side,
                  [(0,.42*r,.54*r,4), (.46*r,.33*r,.38*r,1), (1.45*r,.018*r,.018*r,3)], shares, 9)
    face(previous, 1)


bind = pose('Idle', 0)
parents = {'Root': None, 'Crown': 'Root'}
if not single:
    parents['Mantle'] = 'Crown'
    crown()
for i in range(count):
    appendage(i, bind)
    for j in range(segments + 1):
        parents[f'Arm_{i}_{j}'] = f'Arm_{i}_{j-1}' if j else 'Crown'

points = np.array(vertices)
scale = size / np.ptp(points, axis=0).max()
mesh = bpy.data.meshes.new('Creature')
mesh.from_pydata((points*scale).tolist(), [], faces)
for mat in materials:
    mesh.materials.append(mat)
mesh.polygons.foreach_set('material_index', np.array(slots, dtype=np.int32))
for poly in mesh.polygons:
    poly.use_smooth = len(poly.vertices) == 4
mesh.update()
skin = bpy.data.objects.new('Creature', mesh)
scene.collection.objects.link(skin)
armature = bpy.data.armatures.new('Rig')
rig = bpy.data.objects.new('Rig', armature)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
for name, matrix in bind.items():
    matrix.translation *= scale
    bone = armature.edit_bones.new(name)
    bone.tail = (0, scale/segments, 0)
    bone.matrix = matrix
    if parents[name]:
        bone.parent = armature.edit_bones[parents[name]]
bpy.ops.object.mode_set(mode='OBJECT')
skin.parent = rig
skin.modifiers.new('Armature', 'ARMATURE').object = rig
groups = {name: skin.vertex_groups.new(name=name) for name in bind}
for v, shares in enumerate(weights):
    for name, w in shares.items():
        if w > 0:
            groups[name].add([v], w, 'REPLACE')

rig.animation_data_create()
tracks = rig.animation_data.nla_tracks
report = {}
rest = {n: armature.bones[n].matrix_local.inverted() @ armature.bones[p].matrix_local
        for n, p in parents.items() if p}
for move, frames in clips(form).items():
    action = bpy.data.actions.new(move)
    rig.animation_data.action = action
    report[move] = dict(frames=frames+1, metres_per_second=0)
    for f in range(frames+1):
        matrices = pose(move, f/frames)
        for name, world in matrices.items():
            world.translation *= scale
            parent = parents[name]
            if not parent:
                continue
            local = rest[name] @ matrices[parent].inverted() @ world
            b = rig.pose.bones[name]
            loc, rot, stretch = local.decompose()
            if f and rot.dot(b.rotation_quaternion) < 0:
                rot.negate()
            b.location, b.rotation_quaternion, b.scale = loc, rot, stretch
            for key in ('location', 'rotation_quaternion', 'scale'):
                b.keyframe_insert(key, frame=f)
    track = tracks.new()
    track.name = move
    track.strips.new(move, 0, action)
    rig.animation_data.action = None
    track.mute = True

tracks['Idle'].mute = False
scene.frame_set(0)
contact_sheet.use_cycles(8)
contact_sheet.render_preview(skin, folder / 'rigged-preview.png', np.ptp(points, axis=0)*scale,
                             center=Vector((points.max(0) + points.min(0))*scale/2))
for track in tracks:
    track.mute = False
bpy.ops.export_scene.gltf(filepath=str(folder / 'rigged.glb'), export_animation_mode='NLA_TRACKS',
                          export_force_sampling=True)
bpy.ops.export_scene.fbx(filepath=str(folder / 'rigged.fbx'), object_types={'ARMATURE', 'MESH'},
    apply_scale_options='FBX_SCALE_UNITS', axis_forward='-Y', axis_up='Z', mesh_smooth_type='FACE',
    add_leaf_bones=False, bake_anim_use_all_actions=False, bake_anim_simplify_factor=0)
(folder / 'rigged.json').write_text(json.dumps(dict(clips=report, triangles=sum(len(f)-2 for f in faces))))
