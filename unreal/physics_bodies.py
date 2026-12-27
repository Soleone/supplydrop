"""Physics bodies for a generated character or creature, so that shots hit it and it can fall as a ragdoll.

Unreal's own automatic asset skips every bone under 20 cm, so most creatures would get a few huge balls, and it gives twist
bones bodies of their own. Sent to the editor ahead of import_generated.py.
"""
import math
import re

import unreal

MOST_BODIES = 24
SMALLEST_BODY = .07  # Of the diagonal of the whole mesh. Smaller parts, like fingers, belong to the bone above them.


def spread(points, low=.03, high=.97):
    """The box around the points without their outliers, per axis."""
    ends = []
    for axis in zip(*points):
        axis = sorted(axis)
        ends.append((axis[int(low * (len(axis) - 1))], axis[int(high * (len(axis) - 1))]))
    return ends


def span(points):
    return math.dist(*zip(*spread(points))) if len(points) > 8 else 0


def principal_axes(points):
    """The directions a cloud of points extends in, longest first, right-handed. Jacobi rotations: the editor has no numpy."""
    middle = [sum(axis) / len(points) for axis in zip(*points)]
    offsets = [[p[k] - middle[k] for k in range(3)] for p in points]
    spreads = [[sum(o[i] * o[j] for o in offsets) for j in range(3)] for i in range(3)]
    axes = [[float(i == j) for j in range(3)] for i in range(3)]
    for _ in range(12):
        for i, j in ((0, 1), (0, 2), (1, 2)):
            angle = .5 * math.atan2(2 * spreads[i][j], spreads[i][i] - spreads[j][j])
            c, s = math.cos(angle), math.sin(angle)
            for row in spreads:
                row[i], row[j] = c * row[i] + s * row[j], c * row[j] - s * row[i]
            for rows in (spreads, axes):
                rows[i], rows[j] = [c * a + s * b for a, b in zip(rows[i], rows[j])], [c * b - s * a for a, b in zip(rows[i], rows[j])]
    first, second = (axes[k] for k in sorted(range(3), key=lambda k: -spreads[k][k])[:2])
    return first, second, [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]]


def fitted_shape(points, thinnest):
    """A capsule along the points, or a box when they're flat, like a wing: its middle, axes and size."""
    axes = principal_axes(points)
    ends = spread([[sum(a * b for a, b in zip(p, axis)) for axis in axes] for p in points], .04, .96)
    middle = [sum((low + high) / 2 * axis[k] for (low, high), axis in zip(ends, axes)) for k in range(3)]
    long, wide, thin = (high - low for low, high in ends)
    if thin < .5 * wide:
        return middle, axes, {"box": (long, wide, max(thin, thinnest))}
    radius = (wide + thin) / 4
    return middle, axes, {"radius": radius, "length": max(0, long - 2 * radius)}


def bones_with_bodies(points, parents, smallest=None):
    """Each bone that gets a body with the points it moves, those of smaller bones below it included.
    points and parents are by bone, parents first. A left bone and its right one share a fate."""
    def side(bone):
        return re.sub(r"left|right|_[lr]$", "", re.sub(r"_0\d+$", "", bone.lower()))

    depth = {}
    pairs = {}
    for bone, parent in parents.items():
        depth[bone] = depth.get(parent, -1) + 1
        pairs.setdefault((depth[bone], side(bone)), []).append(bone)
    held = {bone: list(points[bone]) for bone in parents}
    for _, pair in sorted(pairs.items(), key=lambda item: -item[0][0]):
        # Twist bones sit inside another bone's limb.
        if "twist" not in pair[0] and max(span(held[bone]) for bone in pair) >= smallest:
            continue
        for bone in pair:
            if parents[bone]:
                held[parents[bone]] += held.pop(bone)
    kept = {bone: held[bone] for bone in parents if len(held.get(bone, ())) > 8}
    return kept if len(kept) <= MOST_BODIES else bones_with_bodies(points, parents, smallest * 1.15)


def nearest_above(bone, parents, kept):
    bone = parents[bone]
    while bone and bone not in kept:
        bone = parents[bone]
    return bone


def can_add_physics_bodies():
    # Unreal loads this only once someone opens a physics asset.
    unreal.load_module("PhysicsAssetEditor")
    return hasattr(unreal, "PhysicsAssetEditorSubsystem")


def add_physics_bodies(mesh, path):
    """Makes the mesh's physics asset at path and returns it."""
    editor = unreal.get_editor_subsystem(unreal.PhysicsAssetEditorSubsystem)
    names = [str(editor.get_skeleton_bone_name(mesh, i)) for i in range(editor.get_skeleton_bone_count(mesh))]
    above = [editor.get_skeleton_bone_parent_index(mesh, i) for i in range(len(names))]
    parents = {name: names[i] if i >= 0 else None for name, i in zip(names, above)}
    poses = {name: editor.get_skeleton_bone_component_space_transform(mesh, i) for i, name in enumerate(names)}
    points = {name: [poses[name].transform_location(p).to_tuple() for p in editor.get_bone_vertices(mesh, name, True, 0)] for name in names}
    diagonal = span([p for group in points.values() for p in group])
    kept = bones_with_bodies(points, parents, SMALLEST_BODY * diagonal)

    asset = editor.create_physics_asset(path, mesh)
    bodies = {}
    for bone, group in kept.items():
        middle, (long, wide, _), size = fitted_shape(group, .02 * diagonal)
        body = bodies[bone] = editor.create_empty_body(asset, bone)
        pose = poses[bone]
        scale = pose.scale3d.x
        # Capsules run along Z.
        turn = unreal.MathLibrary.make_rot_from_zx(pose.inverse_transform_direction(unreal.Vector(*long)), pose.inverse_transform_direction(unreal.Vector(*wide)))
        at = pose.inverse_transform_location(unreal.Vector(*middle))
        if "box" in size:
            along, across, thin = (side / scale for side in size["box"])
            editor.add_box_to_body(asset, body, at, turn, unreal.Vector(across, thin, along))
        else:
            editor.add_capsule_to_body(asset, body, at, turn, size["radius"] / scale, size["length"] / scale)
    for bone, body in bodies.items():
        # As in Unreal's automatic asset: parts that overlap at rest would push each other away.
        editor.enable_collision_all(asset, body, False)
        parent = nearest_above(bone, parents, kept)
        if not parent:
            continue
        joint = editor.create_constraint(asset, bone, parent)
        editor.set_constraint_ref_frame(asset, joint, unreal.ConstraintFrame.FRAME2, unreal.MathLibrary.make_relative_transform(poses[bone], poses[parent]))
        limited = unreal.AngularConstraintMotion.ACM_LIMITED
        editor.set_constraint_angular_motion(asset, joint, limited, limited, limited)
        editor.set_constraint_angular_limits(asset, joint, 45, 45, 45)
    unreal.SkeletalMeshEditorSubsystem.assign_physics_asset(mesh, asset)
    return asset
