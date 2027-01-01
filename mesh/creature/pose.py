"""Puts the grey picture a hybrid is painted over together from a body and its parts.
blender -b -P pose.py -- out.png wolf scorpion-tail goat-horns"""
import bpy, math, sys
from mathutils import Matrix, Vector

RAISED = ((0, .40, .76, .035), (0, .55, .80, .03), (0, .70, .83, .026), (0, .86, .88, .018))
STUB = ((0, .40, .76, .05), (0, .46, .76, .05), (0, .54, .74, .035))
HANGING = ((0, .39, .77, .04), (0, .52, .72, .045), (0, .63, .56, .05), (0, .70, .38, .045), (0, .76, .22, .02))


def soft(name, clay):
    """Clay that what is added to it melts together in."""
    ball = bpy.data.metaballs.new(name)
    ball.resolution = ball.render_resolution = .012
    ball.threshold = .1
    ball.materials.append(clay)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, ball))
    return ball


def tube(*points, into=None):
    """Through points of (x, y, z, radius)."""
    into = into or SOFT
    for a, b in zip(points, points[1:]):
        steps = max(2, int((Vector(a[:3]) - Vector(b[:3])).length / .012))
        for i in range(steps + 1):
            x, y, z, r = (p + (q - p) * i / steps for p, q in zip(a, b))
            ball = into.elements.new()
            ball.co, ball.radius, ball.stiffness = (x, y, z), 1.25 * r, 1


def both(*points):
    for side in (-1, 1):
        tube(*((side * x, y, z, r) for x, y, z, r in points))


def egg(at, radii):
    ball = SOFT.elements.new()
    ball.type, ball.co, ball.stiffness = 'ELLIPSOID', at, 1
    ball.radius = 1.25 * max(radii)
    ball.size_x, ball.size_y, ball.size_z = (r / max(radii) for r in radii)


# Each returns where a tail starts, where horns do, where the left wing does, and its mouth for gape.
def slim():
    tube((0, -.34, .70, .12), (0, -.2, .68, .135), (0, .1, .71, .115), (0, .32, .72, .115))
    tube((0, -.36, .74, .095), (0, -.50, .86, .085), (0, -.56, .90, .085))
    tube((0, -.58, .92, .085), (0, -.68, .90, .065), (0, -.76, .88, .05))
    both((.10, -.30, .66, .07), (.135, -.27, .48, .045), (.14, -.29, .28, .034), (.14, -.30, .08, .032))
    both((.14, -.31, .035, .038), (.14, -.37, .03, .036))
    both((.09, .33, .70, .085), (.135, .26, .46, .055), (.14, .42, .27, .033), (.14, .39, .08, .030))
    both((.14, .385, .035, .036), (.14, .325, .03, .034))
    return (.42, .76), (.045, -.57, .985), (.08, -.24, .80), ((-.605, .888), (-.81, .866), (.042, .036, .026))


def heavy():
    tube((0, -.30, .60, .19), (0, -.10, .58, .185), (0, .12, .59, .18), (0, .30, .60, .175))
    tube((0, -.40, .64, .14), (0, -.52, .67, .125), (0, -.58, .67, .115))
    tube((0, -.62, .65, .085), (0, -.74, .61, .065), (0, -.80, .59, .055))
    both((.13, -.30, .54, .10), (.155, -.28, .36, .072), (.16, -.29, .20, .060), (.16, -.30, .08, .055))
    both((.16, -.31, .05, .055), (.16, -.38, .045, .05))
    both((.11, .30, .54, .115), (.155, .24, .36, .080), (.16, .36, .21, .056), (.16, .34, .08, .050))
    both((.16, .33, .05, .052), (.16, .27, .045, .048))
    return (.44, .70), (.065, -.55, .77), (.12, -.22, .74), ((-.64, .612), (-.855, .566), (.050, .044, .032))


def gape(hinge, tip, hollow, angle=30):
    """Opens the mouth between those two (y, z): what lies below that line turns down around the hinge, and a throat is
    hollowed out as wide, deep behind the hinge and high as that. Over a closed one FLUX draws no teeth or tongue."""
    scene = bpy.context.scene
    soft = bpy.data.objects['Soft']
    bpy.context.view_layer.update()
    seen = bpy.context.evaluated_depsgraph_get()
    skull = bpy.data.objects.new('Skin', bpy.data.meshes.new_from_object(soft.evaluated_get(seen)))
    scene.collection.objects.link(skull)
    bpy.data.objects.remove(soft)

    def change(thing, kind, **options):
        bpy.context.view_layer.objects.active = thing
        change = thing.modifiers.new('Change', kind)
        for name, value in options.items():
            setattr(change, name, value)
        bpy.ops.object.modifier_apply(modifier='Change')

    def solid(add, at, scale, turn):
        add(location=at, rotation=(turn, 0, 0))
        bpy.context.object.scale = scale
        return bpy.context.object
    hinge, tip = Vector((0, *hinge)), Vector((0, *tip))
    ahead, long = (tip - hinge).normalized(), (tip - hinge).length
    slope, half = math.atan2(ahead.z, -ahead.y), math.radians(angle / 2)
    down = Vector((0, -ahead.z, ahead.y))
    change(skull, 'REMESH', mode='VOXEL', voxel_size=.005)
    below = solid(bpy.ops.mesh.primitive_cube_add, hinge + ahead * .5 + down * .125, (.5, .5, .125), -slope)
    jaw = skull.copy()
    jaw.data = skull.data.copy()
    scene.collection.objects.link(jaw)
    change(jaw, 'BOOLEAN', object=below, operation='INTERSECT', solver='MANIFOLD')
    change(skull, 'BOOLEAN', object=below, operation='DIFFERENCE', solver='MANIFOLD')
    jaw.data.transform(Matrix.Translation(hinge) @ Matrix.Rotation(2 * half, 4, 'X') @ Matrix.Translation(-hinge))
    change(skull, 'BOOLEAN', object=jaw, operation='UNION', solver='MANIFOLD')
    wide, deep, high = hollow
    throat = solid(bpy.ops.mesh.primitive_uv_sphere_add, hinge + (ahead * math.cos(half) + down * math.sin(half)) * long * .42,
        (wide, long * .42 + deep, high), half - slope)
    change(skull, 'BOOLEAN', object=throat, operation='DIFFERENCE', solver='MANIFOLD')
    for tool in (below, jaw, throat):
        bpy.data.objects.remove(tool)
    change(skull, 'REMESH', mode='VOXEL', voxel_size=.005)
    change(skull, 'SMOOTH', iterations=6, factor=.5)
    skull.data.shade_smooth()


def ears(crown):
    x, y, z = crown
    both((.8 * x, y, z, .022), (1.4 * x, y + .01, z + .08, .010))


def tail(start, own):
    y, z = (b - a for a, b in zip(own[0][1:3], start))
    tube(*((x, a + y, b + z, r) for x, a, b, r in own))


def scorpion_tail(start):
    y, z = start
    # Shorter ones do not reach over the head.
    line = [(y + 1.33 * a, z + 1.33 * b, r) for a, b, r in ((0, 0, .052), (.17, .03, .054), (.33, .13, .052), (.42, .29, .049), (.42, .46, .046), (.33, .60, .043))]
    tube(*((0, *p) for p in line))
    for a, b, r in line[1:]:
        egg((0, a, b), (1.22 * r,) * 3)
    y, z, _ = line[-1]
    egg((0, y - .10, z + .065), (.062, .075, .06))
    tube((0, y - .16, z + .075, .032), (0, y - .24, z + .05, .020), (0, y - .30, z - .02, .010))


def goat_horns(crown):
    x, y, z = crown
    both(*((x + a, y + b, z + c, r) for a, b, c, r in ((0, 0, -.02, .026), (.02, .03, .10, .024), (.04, .12, .17, .019), (.06, .22, .15, .013), (.075, .27, .09, .007))))


def hanging_ears(crown):
    x, y, z = crown
    both((x + .02, y + .02, z - .06, .022), (x + .07, y + .04, z - .05, .024), (x + .12, y + .06, z - .05, .010))


def bull_horns(crown):
    x, y, z = crown
    # A horse gets more horns where its ears should be.
    hanging_ears(crown)
    both(*((x + a, y + b, z + c, r) for a, b, c, r in ((0, 0, -.02, .030), (.09, -.01, .02, .028), (.16, -.03, .06, .021), (.20, -.05, .12, .014), (.20, -.07, .18, .009))))


def antlers(crown):
    x, y, z = crown

    def beam(*points):
        both(*((x + a, y + b, z + c, r) for a, b, c, r in points))
    beam((0, 0, -.02, .020), (.06, .06, .10, .018), (.14, .12, .22, .016), (.19, .10, .34, .014), (.18, .04, .44, .011))
    beam((.04, .04, .06, .015), (.07, -.06, .14, .011))
    beam((.12, .11, .19, .014), (.17, .00, .26, .011))
    beam((.19, .10, .33, .013), (.25, .13, .42, .011))


def snake_tail(start):
    y, z = start
    line = [(y + a, z + b, r) for a, b, r in ((0, 0, .052), (.17, .02, .052), (.33, .10, .050), (.42, .25, .047), (.41, .41, .043), (.32, .54, .038), (.23, .66, .034), (.16, .77, .032))]
    tube(*((0, *p) for p in line))
    y, z, _ = line[-1]
    egg((0, y - .05, z + .03), (.062, .075, .042))
    egg((0, y - .12, z + .015), (.042, .065, .032))


# The arm of a wing, (out, back, radius) in its plane, the other edge of its sheet from the tip to the body, and bones in
# the sheet from a joint of the arm. up is how steep it stands, hang how far the sheet hangs down from the arm.
FEATHERED = dict(up=38, hang=0, arm=((0, 0, .040), (.17, .05, .030), (.38, -.04, .022), (.62, .02, .010), (.80, .12, .005)),
    edge=((.82, .17), (.78, .27), (.70, .34), (.60, .38), (.48, .385), (.34, .37), (.18, .36), (.03, .33)), bones=())
BAT = dict(up=50, hang=50, arm=((0, 0, .050), (.20, .09, .034), (.46, -.10, .026), (.74, -.03, .014), (1.0, .16, .005)),
    edge=((1.0, .18), (.86, .27), (.80, .44), (.65, .38), (.54, .51), (.39, .41), (.26, .47), (.13, .38), (.03, .34)),
    bones=((2, (.80, .44)), (2, (.54, .51)), (1, (.26, .47))))


def wings(root, look):
    """Their arms. Returns the outlines of their sheets."""
    up, hang = math.radians(look['up']), math.radians(look['hang'])

    def place(side, p):
        return (side * (root[0] + p[0] * math.cos(up) + p[1] * math.sin(hang) * math.sin(up)), root[1] + p[1] * math.cos(hang),
            root[2] + p[0] * math.sin(up) - p[1] * math.sin(hang) * math.cos(up))
    for side in (-1, 1):
        tube(*((*place(side, a), a[2]) for a in look['arm']))
        for joint, end in look['bones']:
            tube((*place(side, look['arm'][joint]), .010), (*place(side, end), .004))
    return [[place(side, p) for p in (*look['arm'], *look['edge'])] for side in (-1, 1)]


def sheet(outline, clay):
    a, b, c = (Vector(outline[i]) for i in (0, 1, -1))
    up = (b - a).cross(c - a).normalized() * .007
    n = len(outline)
    mesh = bpy.data.meshes.new('Sheet')
    mesh.from_pydata([Vector(p) + s * up for s in (1, -1) for p in outline], [],
        [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1)), *((i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n))])
    mesh.materials.append(clay)
    bpy.context.collection.objects.link(bpy.data.objects.new('Sheet', mesh))


def render(out):
    scene = bpy.context.scene
    scene.render.engine, scene.cycles.device, scene.cycles.samples = 'CYCLES', 'CPU', 16
    scene.render.resolution_x = scene.render.resolution_y = 1024
    world = scene.world = bpy.data.worlds.new('Grey')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (.55, .55, .57, 1)
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy, sun.rotation_euler = 2.5, (math.radians(50), 0, math.radians(-20))
    camera = scene.camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
    for thing in (sun, camera):
        scene.collection.objects.link(thing)
    yaw, up = math.radians(40), math.radians(15)
    back = Vector((math.sin(yaw) * math.cos(up), -math.cos(yaw) * math.cos(up), math.sin(up)))
    camera.rotation_euler, camera.data.lens = back.to_track_quat('Z', 'Y').to_euler(), 125
    bpy.context.view_layer.update()
    seen = bpy.context.evaluated_depsgraph_get()
    corners = [x for thing in scene.objects if thing.type in ('MESH', 'META') for v in thing.evaluated_get(seen).to_mesh().vertices for x in thing.matrix_world @ v.co]
    camera.location = camera.camera_fit_coords(seen, corners)[0]
    # and some room around it
    camera.location += back * .12 * camera.location.length
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


HEAVY = ('bear', 'bull', 'boar', 'badger')
RAISES = ('deer', 'rat', 'boar', 'badger')


def studio():
    """An empty scene and the clay for what goes into it."""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    clay = bpy.data.materials.new('Clay')
    clay.use_nodes = True
    surface = clay.node_tree.nodes['Principled BSDF'].inputs
    surface['Base Color'].default_value, surface['Roughness'].default_value = (.75, .75, .75, 1), .7
    return clay


def main(out, build, *parts):
    global SOFT
    clay = studio()
    SOFT = soft('Soft', clay)
    rump, crown, shoulder, mouth = heavy() if build in HEAVY else slim()
    own = {'scorpion-tail': scorpion_tail, 'snake-tail': snake_tail}
    grow = next((own[part] for part in parts if part in own), None)
    if grow:
        grow(rump)
    else:
        tail(rump, STUB if build == 'bear' else RAISED if build in RAISES else HANGING)
    own = {'goat-horns': goat_horns, 'bull-horns': bull_horns, 'antlers': antlers}
    # Over upright ears FLUX draws a third horn, and over horns the same ones on every bull.
    next((own[part] for part in parts if part in own), hanging_ears if build == 'bull' else ears)(crown)
    outlines = [outline for part, look in (('feathered-wings', FEATHERED), ('bat-wings', BAT)) if part in parts for outline in wings(shoulder, look)]
    gape(*mouth)
    for outline in outlines:
        sheet(outline, clay)
    render(out)


if __name__ == '__main__':
    main(*sys.argv[sys.argv.index('--') + 1:])
