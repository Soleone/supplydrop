"""Closed chest -> body and lid that open on a hinge, headless in Blender. The mesh models draw a lid and its chest badly
apart from each other but well as one closed chest, so this cuts one: both parts keep its shape, texture and seam.

usage: blender -b --python open_lid.py -- chest.glb out_dir [--seam .63] [--front=-x] [--height .5] [--wall .03] [--angle 105]
--seam is where the lid begins, as a share of the height, and --front the side with the lock: both are found by looking
unless given. Writes <name>-open.glb with a clip that opens and closes the lid, <name>-open.fbx with both parts and their collision
for Unreal, and <name>-open.json with the hinge, the inside, where a hand lifts the lid and the collision hulls.

Everything is in meters with Z up. The front faces -Y, so the hinge runs along X at the back. Its origin is in the middle
of the floor. The lid's own origin is on the hinge.
"""
import argparse, json, math, sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

TURNS = {"-y": 0, "x": -90, "y": 180, "-x": 90}  # degrees that bring this side to the front
FPS = 24
SWING = {0: 0, 30: 1, 60: 1, 85: 0, 100: 0}  # how far open at each frame: once around, so that a viewer can loop it
SHADING = "shading"  # the normals the normal map was baked for. The cut keeps them; computed again, they flicker along it
STAIN = .15  # how far a color is from the usual one of its wall


def load(path, height):
    """The chest as one mesh with its parts welded, standing on the floor."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    chest = next(o for o in bpy.data.objects if o.type == "MESH")
    if len(chest.data.materials) != 1:
        raise SystemExit("Can't open it: it has glass")
    chest.data.transform(chest.matrix_world)
    normals = np.array([n.vector[:] for n in chest.data.corner_normals])
    chest.data.attributes.new(SHADING, "FLOAT_VECTOR", "CORNER").data.foreach_set("vector", normals.ravel())
    bm = bmesh.new()
    bm.from_mesh(chest.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    low, high = bounds(bm)
    scale = height / (high.z - low.z) if height else 1
    middle = (low + high) / 2
    bm.transform(Matrix.Scale(scale, 4) @ Matrix.Translation((-middle.x, -middle.y, -low.z)))
    drop_hidden(bm)
    return bm, chest.data.materials[0]


def bounds(bm):
    points = np.array([v.co[:] for v in bm.verts])
    return Vector(points.min(0)), Vector(points.max(0))


def pieces(bm):
    left = set(bm.faces)
    while left:
        piece, edge = set(), [left.pop()]
        while edge:
            face = edge.pop()
            piece.add(face)
            near = {f for e in face.edges for f in e.link_faces} & left
            left -= near
            edge += near
        yield piece


def drop_hidden(bm):
    """Generated chests often have a second shell just inside the first."""
    bm.faces.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    low, high = bounds(bm)
    seen = set()
    for axis in range(3):
        for side in (-1, 1):
            for a in np.linspace(.01, .99, 80):
                for b in np.linspace(.01, .99, 80):
                    start = Vector((0, 0, 0))
                    start[axis] = high[axis] + 1 if side > 0 else low[axis] - 1
                    for other, share in zip([i for i in range(3) if i != axis], (a, b)):
                        start[other] = low[other] + share * (high[other] - low[other])
                    way = Vector((0, 0, 0))
                    way[axis] = -side
                    seen.add(tree.ray_cast(start, way)[2])
    hidden = [f for piece in pieces(bm) if sum(f.index in seen for f in piece) < .1 * len(piece) for f in piece]
    bmesh.ops.delete(bm, geom=hidden, context="FACES")


class Outside:
    """What rays from outside hit, straight at one side of the chest."""
    def __init__(self, bm):
        self.tree = BVHTree.FromBMesh(bm)
        self.far = 10 * (bounds(bm)[1] - bounds(bm)[0]).length

    def hit(self, side, axis, point):
        """side is -1 or 1, the end of the axis the ray comes from."""
        start, way = Vector(point), Vector((0, 0, 0))
        start[axis], way[axis] = side * self.far, -side
        return self.tree.ray_cast(start, way)

    def depths(self, side, axis, points):
        return np.array([hit[axis] for hit in (self.hit(side, axis, p)[0] for p in points) if hit])


def inside(bm, seam, wall):
    """The hollow: its sides, its floor, and the lid's ceiling from front to back. Thinnest where the chest is slimmest."""
    outside = Outside(bm)
    low, high = bounds(bm)
    span = np.linspace(-.42, .42, 25)
    heights = np.linspace(.12, 1, 20) * seam
    size = high - low
    x0 = np.percentile(outside.depths(-1, 0, [(0, y * size.y, z) for y in span for z in heights]), 98) + wall
    x1 = np.percentile(outside.depths(1, 0, [(0, y * size.y, z) for y in span for z in heights]), 2) - wall
    y0 = np.percentile(outside.depths(-1, 1, [(x * size.x, 0, z) for x in span for z in heights]), 98) + wall
    y1 = np.percentile(outside.depths(1, 1, [(x * size.x, 0, z) for x in span for z in heights]), 2) - wall
    across = np.linspace(x0, x1, 25)
    floor = np.percentile(outside.depths(-1, 2, [(x, y, 0) for x in across for y in np.linspace(y0, y1, 25)]), 95) + wall
    while True:
        ys = np.linspace(y0, y1, 13)
        step = ys[1] - ys[0]
        tops = [outside.depths(1, 2, [(x, y + d * step, 0) for x in across for d in (-.5, 0, .5)]).min() for y in ys]
        ceiling = np.array(tops) - wall
        if ceiling.min() > seam + wall / 2:
            return dict(x=(x0, x1), y=(y0, y1), floor=floor, ys=ys, ceiling=ceiling)
        # A round lid is too low at its edges to be hollow there.
        y0, y1 = (y0 + step / 4, y1) if ceiling[0] < ceiling[-1] else (y0, y1 - step / 4)
        if y1 - y0 < size.y / 3:
            raise SystemExit("Can't open it: the lid would be too flat to be hollow. Choose a lower place for it to begin.")


def cut(bm, seam, keep_top):
    """One part of the shell and the edges where it was cut."""
    part = bm.copy()
    bmesh.ops.bisect_plane(part, geom=[*part.verts, *part.edges, *part.faces], dist=1e-6, plane_co=(0, 0, seam), plane_no=(0, 0, 1),
                           clear_inner=keep_top, clear_outer=not keep_top)
    return part, [e for e in part.edges if e.is_boundary and all(abs(v.co.z - seam) < 1e-5 for v in e.verts)]


def outlines(edges):
    """Closed loops of edges, longest first."""
    left, loops = set(edges), []
    while left:
        loop, ends = [], [left.pop()]
        while ends:
            edge = ends.pop()
            loop.append(edge)
            near = {e for v in edge.verts for e in v.link_edges} & left
            left -= near
            ends += near
        loops.append(loop)
    loops.sort(key=lambda loop: -sum(e.calc_length() for e in loop))
    return loops


def hollow(part, edges, room, seam, keep_top):
    """Closes the cut with a rim and gives the part an inside. The new faces get the second material."""
    first, *others = outlines(edges)
    ring = {}
    for e in first:
        for v in e.verts:
            ring[v] = ring.get(v, 0) + 1
    if set(ring.values()) != {2}:
        raise SystemExit("Can't open it: there is a hole where the lid begins. Choose another place.")
    (x0, x1), (y0, y1) = room["x"], room["y"]
    corners = [part.verts.new((x, y, seam)) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    inner = [part.edges.new((corners[i], corners[i - 1])) for i in range(4)]
    up = Vector((0, 0, -1 if keep_top else 1))
    made = bmesh.ops.triangle_fill(part, edges=[*first, *inner], use_beauty=True, use_dissolve=False, normal=up)["geom"]
    for loop in others:
        made += bmesh.ops.triangle_fill(part, edges=loop, use_beauty=True, use_dissolve=False, normal=up)["geom"]
    new = [f for f in made if isinstance(f, bmesh.types.BMFace)]
    for f in new:
        f.normal_update()
        if f.normal.dot(up) < 0:
            f.normal_flip()
    if keep_top:
        rows = [[part.verts.new((x, y, z)) for y, z in zip(room["ys"], room["ceiling"])] for x in (x0, x1)]
        a, b = rows
        walls = [[corners[0], a[0], b[0], corners[1]], [corners[2], b[-1], a[-1], corners[3]],
                 [corners[3], *a[::-1], corners[0]], [corners[1], *b, corners[2]]]
        walls += [[a[i], a[i + 1], b[i + 1], b[i]] for i in range(len(a) - 1)]
    else:
        floor = [part.verts.new((v.co.x, v.co.y, room["floor"])) for v in corners]
        walls = [[corners[i], corners[(i + 1) % 4], floor[(i + 1) % 4], floor[i]] for i in range(4)] + [floor]
    middle = Vector(((x0 + x1) / 2, (y0 + y1) / 2, seam))
    for points in walls:
        f = part.faces.new(points)
        f.normal_update()
        if f.normal.dot(middle - f.calc_center_median()) < 0:
            f.normal_flip()
        new.append(f)
    for f in new:
        f.material_index = 1
        f.smooth = False
        for e in f.edges:
            e.smooth = False
    return new


def find_image(material, slot):
    """The texture behind one input of a material, however many nodes are between."""
    socket = material.node_tree.nodes["Principled BSDF"].inputs[slot]
    while (node := socket.links[0].from_node).type != "TEX_IMAGE":
        socket = next(i for i in node.inputs if i.links)
    return node.image


def pixels(image):
    return np.array(image.pixels[:], np.float32).reshape(image.size[1], image.size[0], 4)


class Look:
    """The walls as they look from straight outside: color, occlusion, roughness, metal and position of every point asked for."""
    def __init__(self, bm, material):
        self.outside, self.faces, self.uv = Outside(bm), bm.faces, bm.loops.layers.uv.active
        self.color, self.rough = (pixels(find_image(material, slot)) for slot in ("Base Color", "Roughness"))
        bm.faces.ensure_lookup_table()

    def __call__(self, side, axis, across, up):
        out = np.full((len(up), len(across), 7), np.nan, np.float32)
        for row, z in enumerate(up):
            for col, a in enumerate(across):
                point, _, index, _ = self.outside.hit(side, axis, (a, a, z))
                if point is None:
                    continue
                loops = self.faces[index].loops
                shares = poly_3d_calc([l.vert.co for l in loops], point)
                u, v = sum((l[self.uv].uv * share for l, share in zip(loops, shares)), Vector((0, 0)))
                size = len(self.color)
                at = min(size - 1, max(0, int(v * size))), min(size - 1, max(0, int(u * size)))
                out[row, col] = *self.color[at][:3], *self.rough[at][:3], point[axis]
        return out


def find_lid(bm, material):
    """Where the lid begins, as a share of the height, and the side with the lock. All around the chest the lid either
    sticks out over the body or leaves a dark line."""
    look, (low, high) = Look(bm, material), bounds(bm)
    size, tall = high - low, high.z - low.z
    shares = np.linspace(.3, .9, 121)
    found, lock = np.zeros(len(shares)), {}
    for axis in (0, 1):
        across = np.linspace(-.4, .4, 33) * size[1 - axis]
        for side in (-1, 1):
            seen = look(side, axis, across, shares * tall)
            out, light = side * seen[:, :, 6] / tall, seen[:, :, :3].mean(2)
            light /= np.nanmedian(light)
            lip = np.pad(out[6:] - out[:-6], ((3, 3), (0, 0)))
            # The line can go up and down a little.
            darkest = np.minimum(np.minimum(light[2:-4], light[3:-3]), light[4:-2])
            line = np.pad((light[6:] + light[:-6]) / 2 - darkest, ((3, 3), (0, 0)))
            found += np.nanmedian(lip.clip(-.05, .05), 1) / .02 + np.nanmedian(line, 1) / .15
            # The hinge is along one of the long sides.
            if size[axis] <= 1.02 * size[1 - axis]:
                middle = np.abs(across) < .12 * size[1 - axis]
                sticks_out = out[:, middle] - np.nanmedian(out, 1)[:, None]
                lock[("-" if side < 0 else "") + "xy"[axis]] = np.nanpercentile(sticks_out, 97)
    return float(shares[found.argmax()]), max(lock, key=lock.get)


def largest(clean):
    """The largest rectangle of true cells, as slices."""
    best, found = 0, None
    heights = np.zeros(clean.shape[1], int)
    for row, cells in enumerate(clean):
        heights = np.where(cells, heights + 1, 0)
        for left in range(len(heights)):
            tall = heights[left]
            for right in range(left, len(heights)):
                tall = min(tall, heights[right])
                if not tall:
                    break
                if tall * (right - left + 1) > best:
                    best = tall * (right - left + 1)
                    found = slice(row - tall + 1, row + 1), slice(left, right + 1)
    return found


def boards(bm, material, seam, wall):
    """A material for the inside: the largest bare patch of the chest's own walls, mirrored so that it repeats."""
    look = Look(bm, material)
    low, high = bounds(bm)
    choices = []
    for axis in (0, 1):
        other = 1 - axis
        for side in (-1, 1):
            across = np.linspace(low[other] * .9, high[other] * .9, 72)
            up = np.linspace(.08 * seam, .95 * seam, 48)
            seen = look(side, axis, across, up)
            flat = np.abs(seen[:, :, 6] - np.nanmedian(seen[:, :, 6])) < wall / 3
            hue = seen[:, :, :3] / seen[:, :, :3].sum(2, keepdims=True)
            plain = np.abs(hue - np.nanmedian(hue, (0, 1))).sum(2) < STAIN  # the mirror would repeat a stain
            for bare in (flat & plain & (seen[:, :, 5] < .3), flat):
                patch = largest(bare)
                if patch:
                    rows, cols = patch
                    area = (up[rows][-1] - up[rows][0]) * (across[cols][-1] - across[cols][0])
                    choices.append((bare is not flat and area > .05 * seam * (high.x - low.x), area, side, axis, across[cols], up[rows]))
    _, _, side, axis, across, up = max(choices, key=lambda c: c[:2])
    wide, tall = across[-1] - across[0], up[-1] - up[0]
    rows = 2 ** int(np.clip(np.round(np.log2(256 * tall / wide)), 4, 9))  # Unreal makes no smaller versions of other sizes
    fine = look(side, axis, np.linspace(across[0], across[-1], 256), np.linspace(up[0], up[-1], rows))
    fine = np.nan_to_num(fine, nan=float(np.nanmedian(fine[:, :, 3])))

    inner = bpy.data.materials.new(f"{material.name}_inside")
    inner.use_nodes = True
    nodes, links = inner.node_tree.nodes, inner.node_tree.links
    bsdf = nodes["Principled BSDF"]
    tile = np.concatenate([fine, fine[:, ::-1]], 1)
    tile = np.concatenate([tile, tile[::-1]], 0)
    image = bpy.data.images.new("inside", tile.shape[1], tile.shape[0])
    image.pixels.foreach_set(np.dstack([tile[:, :, :3], np.ones(tile.shape[:2], np.float32)]).astype(np.float32).ravel())
    image.pack()
    node = nodes.new("ShaderNodeTexImage")
    node.image = image
    links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = float(np.median(fine[:, :, 4]))
    bsdf.inputs["Metallic"].default_value = float(round(np.median(fine[:, :, 5])))
    return inner, (2 * wide, 2 * tall)


def lay(faces, uv, tile):
    """Texture coordinates of the inside at the real size of the boards, which run along each wall."""
    for f in faces:
        steepest = max(range(3), key=lambda axis: abs(f.normal[axis]))
        across, up = {0: (1, 2), 1: (0, 2), 2: (0, 1)}[steepest]
        for loop in f.loops:
            loop[uv].uv = loop.vert.co[across] / tile[0], loop.vert.co[up] / tile[1]


def hulls(room, seam, low, high, bm):
    """Convex shapes for physics that leave the inside free: walls and floor of the body, ends and ceiling of the lid."""
    (x0, x1), (y0, y1) = room["x"], room["y"]
    floor = room["floor"]
    box = lambda a, b: [[x, y, z] for x in (a[0], b[0]) for y in (a[1], b[1]) for z in (a[2], b[2])]
    X0, Y0, X1, Y1 = low.x, low.y, high.x, high.y
    body = [box((X0, Y0, 0), (X1, Y1, floor)), box((X0, Y0, floor), (x0, Y1, seam)), box((x1, Y0, floor), (X1, Y1, seam)),
            box((x0, Y0, floor), (x1, y0, seam)), box((x0, y1, floor), (x1, Y1, seam))]
    outside = Outside(bm)
    top = lambda y: float(np.median(outside.depths(1, 2, [(x, y, 0) for x in np.linspace(x0, x1, 9)])))
    ys, ceiling = room["ys"][::3], room["ceiling"][::3]
    edge = .02 * (Y1 - Y0)
    profile = [(Y0, seam), (Y0, top(Y0 + edge)), *[(y, top(y)) for y in ys], (Y1, top(Y1 - edge)), (Y1, seam)]
    lid = [[[x, y, z] for x in ends for y, z in profile] for ends in ((X0, x0), (x1, X1))]
    lid += [[[x, y, z] for x in (x0, x1) for y, z in ((a, c), (b, d), (a, top(a)), (b, top(b)))]
            for a, b, c, d in zip(ys, ys[1:], ceiling, ceiling[1:])]
    lid += [[[x, y, z] for x in (x0, x1) for y, z in ((Y0, seam), (y0, seam), (Y0, top(Y0 + edge)), (y0, top(y0)))],
            [[x, y, z] for x in (x0, x1) for y, z in ((Y1, seam), (y1, seam), (Y1, top(Y1 - edge)), (y1, top(y1)))]]
    return body, lid


def to_object(bm, name, materials, origin):
    mesh = bpy.data.meshes.new(name)
    bm.transform(Matrix.Translation(-origin))
    bm.to_mesh(mesh)
    for material in materials:
        mesh.materials.append(material)
    normals = np.array([n.vector[:] for n in mesh.attributes[SHADING].data])
    for face in mesh.polygons:
        if face.material_index:
            normals[list(face.loop_indices)] = face.normal
    mesh.normals_split_custom_set(normals)
    mesh.attributes.remove(mesh.attributes[SHADING])
    obj = bpy.data.objects.new(name, mesh)
    obj.location = origin
    bpy.context.collection.objects.link(obj)
    return obj


def unreal_material(name, images, folder):
    """The packed texture has no slot in FBX, so it travels as the roughness. The importer finds it by its name.
    Only images with a file are embedded in a way that Unreal can read."""
    material = bpy.data.materials.new(f"M_{name}")
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    bsdf = nodes["Principled BSDF"]
    for channel, image in images.items():
        node = nodes.new("ShaderNodeTexImage")
        node.image = image.copy()
        node.image.name = f"T_{name}_{channel}"
        node.image.filepath_raw = str(folder / f"T_{name}_{channel}.png")
        node.image.file_format = "PNG"
        node.image.save()
        if channel != "BaseColor":
            node.image.colorspace_settings.name = "Non-Color"
        out = node.outputs["Color"]
        if channel == "Normal":
            bump = nodes.new("ShaderNodeNormalMap")
            links.new(out, bump.inputs["Color"])
            out = bump.outputs["Normal"]
        links.new(out, bsdf.inputs[{"BaseColor": "Base Color", "ORM": "Roughness"}.get(channel, channel)])
    return material


def plain_image(name, color):
    image = bpy.data.images.new(name, 8, 8)
    image.colorspace_settings.name = "Non-Color"
    image.pixels.foreach_set(np.tile(np.float32([*color, 1]), 64))
    image.pack()
    return image


def export_fbx(path, parts, material, inner, folder):
    """parts: each object and its hulls. Both lie at the origin: Unreal would bake where they are into the mesh."""
    color, rough, normal = (find_image(material, kind) for kind in ("Base Color", "Roughness", "Normal"))
    bsdf = inner.node_tree.nodes["Principled BSDF"]
    dressed = [unreal_material(path.stem, {"BaseColor": color, "Normal": normal, "ORM": rough}, folder),
               unreal_material(f"{path.stem}Inside", {
                   "BaseColor": find_image(inner, "Base Color"), "Normal": plain_image("flat", (.5, .5, 1)),
                   "ORM": plain_image("even", (1, bsdf.inputs["Roughness"].default_value, bsdf.inputs["Metallic"].default_value))}, folder)]
    out = []
    for obj, hulls in parts:
        origin = obj.location.copy()
        obj.animation_data_clear()
        obj.location = 0, 0, 0
        obj.rotation_euler = 0, 0, 0
        for slot, new in zip(obj.material_slots, dressed):
            slot.material = new
        out.append(obj)
        for index, points in enumerate(hulls):
            bm = bmesh.new()
            for point in points:
                bm.verts.new(Vector(point) - origin)
            bmesh.ops.convex_hull(bm, input=bm.verts)
            mesh = bpy.data.meshes.new("hull")
            bm.to_mesh(mesh)
            out.append(bpy.data.objects.new(f"UCX_{obj.name}_{index:02}", mesh))
            bpy.context.collection.objects.link(out[-1])
    for obj in bpy.data.objects:
        obj.select_set(obj in out)
    bpy.ops.export_scene.fbx(filepath=str(path), use_selection=True, apply_scale_options="FBX_SCALE_UNITS", axis_forward="-Y", axis_up="Z",
                             mesh_smooth_type="FACE", path_mode="COPY", embed_textures=True, bake_space_transform=False,
                             bake_anim=False)


def sweep(body, lid, hinge, angle):
    """How deep the lid goes into the body on its way, and at which degree."""
    still, deepest = BVHTree.FromBMesh(body), (0, 0)
    points = [v.co - hinge for v in lid.verts]
    for degree in range(1, angle + 1):
        turn = Matrix.Rotation(-math.radians(degree), 3, "X")
        for point in points:
            at = turn @ point + hinge
            if at.z < hinge.z - 1e-5:
                # Straight up from inside, the first face is seen from behind.
                normal = still.ray_cast(at, Vector((0, 0, 1)))[1]
                if normal and normal.z > 0:
                    deepest = max(deepest, (still.find_nearest(at)[3], degree))
    return deepest


def open_chest(path, out, seam=None, front=None, height=None, wall=None, angle=105):
    chest, material = load(path, height)
    found = find_lid(chest, material)
    share, front = seam or found[0], front or found[1]
    turn = Matrix.Rotation(math.radians(TURNS[front]), 3, "Z")
    chest.transform(turn.to_4x4())
    shading = chest.loops.layers.float_vector[SHADING]
    for f in chest.faces:
        for loop in f.loops:
            loop[shading] = turn @ loop[shading]
    name = f"{path.stem}-open"
    low, high = bounds(chest)
    seam = share * high.z
    wall = wall or .035 * max(high - low)
    room = inside(chest, seam, wall)
    inner, tile = boards(chest, material, seam, wall)
    parts = {}
    for keep_top in (False, True):
        part, edges = cut(chest, seam, keep_top)
        faces = hollow(part, edges, room, seam, keep_top)
        lay(faces, part.loops.layers.uv.active, tile)
        bmesh.ops.triangulate(part, faces=part.faces)
        parts["lid" if keep_top else "body"] = part
    # All of the lid in front of the hinge starts above it and can't turn into the body. So the hinge is behind the wall
    # with all its unevenness, but not behind a clasp or handle, which would leave the lid floating.
    outside = Outside(chest)
    back = [outside.depths(1, 1, [(x, 0, z) for x in np.linspace(.8 * low.x, .8 * high.x, 41)]) for z in np.linspace(seam - wall, seam + wall, 9)]
    hinge = Vector((0, max(np.percentile(row, 85) for row in back), seam))
    deep, at = sweep(parts["body"], parts["lid"], hinge, angle)
    body_hulls, lid_hulls = hulls(room, seam, low, high, chest)

    # The lid's lower edge at the front, on either side of the lock.
    outside = Outside(parts["lid"])
    lift = []
    for x in (-.25, .25):
        x *= high.x - low.x
        point = outside.hit(-1, 1, (x, 0, seam + .15 * wall))[0]
        lift.append(dict(part="lid", point=[x, point.y, seam], palm=[0, 0, 1], fingers=[0, 1, 0]))

    triangles = {k: len(p.faces) for k, p in parts.items()}
    body = to_object(parts["body"], f"{name}_body", [material, inner], Vector((0, 0, 0)))
    lid = to_object(parts["lid"], f"{name}_lid", [material, inner], hinge)
    bpy.context.scene.render.fps = FPS
    for frame, how_far in SWING.items():
        lid.rotation_euler = -math.radians(angle) * how_far, 0, 0
        lid.keyframe_insert("rotation_euler", frame=frame)
    lid.animation_data.action.name = "Open"
    bpy.context.scene.frame_end = max(SWING)
    bpy.context.scene.frame_set(0)
    for obj in bpy.data.objects:
        obj.select_set(obj in (body, lid))
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out / f"{name}.glb"), use_selection=True, export_format="GLB")

    with TemporaryDirectory() as folder:
        export_fbx(out / f"{name}.fbx", [(body, body_hulls), (lid, lid_hulls)], material, inner, Path(folder))
    facts = dict(
        source=path.name, units="m", axes="Z up, front -Y", front=front, seam_share=share, seam=seam,
        size=list(high - low), wall=wall, triangles=triangles,
        parts=dict(body=dict(origin=[0, 0, 0], hulls=body_hulls), lid=dict(origin=list(hinge), hulls=lid_hulls)),
        hinge=dict(point=list(hinge), axis=[-1, 0, 0], limits=[0, angle]),
        inside=dict(low=[room["x"][0], room["y"][0], room["floor"]], high=[room["x"][1], room["y"][1], seam]),
        grips=lift, crossing=dict(depth=deep, degree=at),
    )
    (out / f"{name}.json").write_text(json.dumps(facts, indent=1, default=float))
    print(json.dumps({k: facts[k] for k in ("front", "seam_share", "size", "wall", "triangles", "inside", "crossing")}, default=float))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("chest", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--seam", type=float)
    parser.add_argument("--front", choices=TURNS)
    parser.add_argument("--height", type=float)
    parser.add_argument("--wall", type=float)
    parser.add_argument("--angle", type=int, default=105)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    open_chest(args.chest, args.out, args.seam, args.front, args.height, args.wall, args.angle)
