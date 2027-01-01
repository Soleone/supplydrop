"""Divides the skin of a mesh into numbered patches, along its edges and where its color changes, for a language model to say which of them
are hard. What it says about a number fits the mesh better than a place it points at.
usage: python patches.py stem    reads <stem>.glb with its colors. Writes <stem>.patches.npz with v, f and the patch of each point, from 1 on,
and <stem>.patches-1.png to -4.png, two views each. Prints how many patches there are."""
import heapq, json, struct, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt, median_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

COUNT = 90
# the small pieces that patches are put together from
PIECES = 1500
SIDE = 900
LOOKS = (('front left', 35, 15), ('left', 90, 5), ('back right', 215, 20), ('right', 270, 5),
    ('front', 0, 5), ('above', 0, 80), ('below', 20, -45), ('front right', -35, 15))

def load(file):
    """Points, triangles and colors of the preview that mesh_trellis.py writes, turned to stand on Z and face -Y."""
    data = file.read_bytes()
    long = struct.unpack('<I', data[12:16])[0]
    gltf, data = json.loads(data[20:20 + long]), data[28 + long:]
    types = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
    def read(i):
        a = gltf['accessors'][i]
        view, kind, wide = gltf['bufferViews'][a['bufferView']], np.dtype(types[a['componentType']]), {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[a['type']]
        return np.ndarray((a['count'], wide), kind, data, view.get('byteOffset', 0) + a.get('byteOffset', 0), (view.get('byteStride') or wide * kind.itemsize, kind.itemsize)).copy()
    part = gltf['meshes'][0]['primitives'][0]
    color = read(part['attributes']['COLOR_0'])[:, :3]
    color = color / (np.iinfo(color.dtype).max if color.dtype.kind == 'u' else 1)
    return read(part['attributes']['POSITION']).astype(float)[:, [0, 2, 1]] * [1, -1, 1], read(part['indices']).reshape(-1, 3).astype(int), color

def normals(v, f):
    """Of each triangle and of each point, and the area around each point."""
    face = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    point, area = np.zeros_like(v), np.zeros(len(v))
    for k in range(3):
        np.add.at(point, f[:, k], face)
        np.add.at(area, f[:, k], np.linalg.norm(face, axis=1) / 6)
    unit = lambda x: x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-12)
    return unit(face), unit(point), area

def raster(q, f, side):
    """Which triangle each pixel shows, or -1. q: points in pixels, and how near they are."""
    t = q[f]
    low = np.floor(t[..., :2].min(1)).astype(int)
    size = (np.ceil(t[..., :2].max(1)).astype(int) - low).max(1) + 1
    near, own = np.full(side * side, -np.inf), np.full(side * side, -1)
    a, b, c = t[:, 0], t[:, 1], t[:, 2]
    flat = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    steps = [0, 2, 3, 4, 6, 8, 12, 16, 32, 64, 128, 256, 4 * side]
    for least, most in zip(steps, steps[1:]):
        some = np.flatnonzero((abs(flat) > 1e-9) & (size > least) & (size <= most))
        if not len(some):
            continue
        wide = min(most, size[some].max())
        oy, ox = (o.ravel() for o in np.mgrid[0:wide, 0:wide])
        for i in np.array_split(some, max(1, len(some) * wide * wide // 2000000)):
            x, y = low[i, :1] + ox, low[i, 1:] + oy
            px, py, d = x + 0.5 - c[i, :1], y + 0.5 - c[i, 1:2], flat[i, None]
            s = ((b[i, 1] - c[i, 1])[:, None] * px + (c[i, 0] - b[i, 0])[:, None] * py) / d
            u = ((c[i, 1] - a[i, 1])[:, None] * px + (a[i, 0] - c[i, 0])[:, None] * py) / d
            on = (s >= -1e-6) & (u >= -1e-6) & (s + u <= 1 + 1e-6) & (x >= 0) & (y >= 0) & (x < side) & (y < side)
            z = (s * a[i, 2:] + u * b[i, 2:] + (1 - s - u) * c[i, 2:])[on]
            at, face = (y * side + x)[on], np.broadcast_to(i[:, None], on.shape)[on]
            # the nearest of each pixel
            order = np.argsort(z)
            last = np.full(side * side, -1)
            last[at[order]] = order
            at = np.flatnonzero(last >= 0)
            at = at[z[last[at]] > near[at]]
            near[at], own[at] = z[last[at]], face[last[at]]
    return own.reshape(side, side)

def seen_from(v, way, up, side):
    """The points as a camera there sees them, filling the picture."""
    right = np.cross(up, way)
    right /= np.linalg.norm(right)
    q = np.c_[v @ right, -v @ np.cross(way, right), v @ way]
    low, high = q[:, :2].min(0), q[:, :2].max(0)
    q[:, :2] = (q[:, :2] - (low + high) / 2) / (high - low).max() * 0.96 * side + side / 2
    return q

def outside(v, f):
    """The points that can be seen. Generated meshes have a second wall inside."""
    ways = [np.array(w, float) - 1 for w in np.ndindex(3, 3, 3) if abs(np.array(w) - 1).sum() in (1, 3)]
    def look(way):
        own = raster(seen_from(v, way / np.linalg.norm(way), [0, 1.0, 0] if abs(way[2]) == 1 and not way[:2].any() else [0, 0, 1.0], 500), f, 500)
        return f[np.unique(own[own >= 0])]
    out = np.zeros(len(v), bool)
    with ThreadPoolExecutor(6) as pool:
        for points in pool.map(look, ways):
            out[points] = True
    return out

def lab(color):
    x = color @ np.array([[.4124, .2126, .0193], [.3576, .7152, .1192], [.1805, .0722, .9505]]) / [.9505, 1, 1.089]
    x = np.cbrt(np.maximum(x, 1e-6))
    return np.c_[116 * x[:, 1] - 16, 500 * (x[:, 0] - x[:, 1]), 200 * (x[:, 1] - x[:, 2])]

def divide(v, f, normal, color, area):
    """The patch of each point: small pieces, of which the two neighbors that differ least become one until few enough are left."""
    n, big = len(v), np.ptp(v, 0).max()
    a, b = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0).T
    web = coo_matrix((np.ones(2 * len(a)), (np.r_[a, b], np.r_[b, a])), (n, n)).tocsr()
    count = np.maximum(np.asarray(web.sum(1)).ravel(), 1)[:, None]
    shade, way = lab(color), normal
    for _ in range(8):
        shade = 0.5 * shade + 0.5 * (web @ shade) / count
    for _ in range(6):
        way = way + (web @ way) / count
        way = way / np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-9)
    mean = lambda x, own, weight, m: np.stack([np.bincount(own, x[:, k] * weight, m) for k in range(x.shape[1])], 1) / np.maximum(np.bincount(own, weight, m), 1e-12)[:, None]
    look = np.c_[v / big * 40, shade / 8, way * 2]
    middle = look[np.random.default_rng(0).choice(n, min(PIECES, n), replace=False)]
    for _ in range(4):
        own = cKDTree(middle).query(look)[1]
        middle = np.where(np.bincount(own, minlength=len(middle))[:, None] > 0, mean(look, own, np.ones(n), len(middle)), middle)
    same = own[a] == own[b]
    m, own = connected_components(coo_matrix((np.ones(same.sum()), (a[same], b[same])), (n, n)), False)
    traits, size = list(mean(np.c_[shade / 14, way * 0.8, v / big * 5], own, area, m)), list(np.bincount(own, area, m))
    near = [set() for _ in range(m)]
    for i, j in np.unique(np.c_[own[a], own[b]][~same], axis=0).tolist():
        near[i].add(j)
        near[j].add(i)
    # a piece that floats by itself belongs to what it is nearest to
    _, loose = connected_components(web, False)
    main = np.flatnonzero(loose == np.bincount(loose).argmax())
    tree = cKDTree(v[main])
    for k in np.unique(loose[loose != loose[main[0]]]):
        mine = np.flatnonzero(loose == k)
        far, to = tree.query(v[mine])
        i, j = own[mine[far.argmin()]], own[main[to[far.argmin()]]]
        near[i].add(j)
        near[j].add(i)
    price = lambda i, j: size[i] * size[j] / max(size[i] + size[j], 1e-12) * ((traits[i] - traits[j]) ** 2).sum()
    heap = [(price(i, j), i, j) for i in range(m) for j in near[i] if i < j]
    heapq.heapify(heap)
    into, left = list(range(m)), m
    while left > COUNT and heap:
        _, i, j = heapq.heappop(heap)
        if into[i] != i or into[j] != j:
            continue
        new = len(into)
        into.append(new)
        into[i] = into[j] = new
        traits.append((traits[i] * size[i] + traits[j] * size[j]) / max(size[i] + size[j], 1e-12))
        size.append(size[i] + size[j])
        near.append({k for k in near[i] | near[j] if into[k] == k})
        for k in near[new]:
            near[k].add(new)
            heapq.heappush(heap, (price(k, new), k, new))
        left -= 1
    def top(i):
        while into[i] != i:
            i = into[i]
        return i
    return np.unique([top(i) for i in range(m)], return_inverse=True)[1][own] + 1

def view(v, f, face_normal, color, patch, name, yaw, pitch):
    """One picture of it with its patches outlined and numbered."""
    y, t = np.radians([yaw, pitch])
    way = np.array([np.sin(y) * np.cos(t), -np.cos(y) * np.cos(t), np.sin(t)])
    own = raster(seen_from(v, way, [0, 0, 1.0], SIDE), f, SIDE)
    on, sun = own >= 0, (way + [0, 0, 0.5]) / np.linalg.norm(way + [0, 0, 0.5])
    bright = np.clip(color[f[own[on]]].mean(1) * 1.8, 0, 1)
    picture = np.full((SIDE, SIDE, 3), 0.72)
    picture[on] = np.where(bright < 0.0031308, 12.92 * bright, 1.055 * np.maximum(bright, 1e-9) ** (1 / 2.4) - 0.055) * (0.5 + 0.5 * abs(face_normal[own[on]] @ sun))[:, None]
    shown = median_filter(np.where(on, np.sort(patch[f], 1)[:, 1][own], 0), 5)
    edge = np.zeros_like(on)
    edge[:, 1:] |= shown[:, 1:] != shown[:, :-1]
    edge[1:] |= shown[1:] != shown[:-1]
    picture[edge] = 1, 1, 0
    picture = Image.fromarray((picture * 255).astype(np.uint8))
    draw, font = ImageDraw.Draw(picture), ImageFont.load_default(20)
    draw.text((10, 10), name, fill=(0, 0, 0), font=font)
    for k in np.unique(shown[shown > 0]):
        y, x = np.nonzero(shown == k)
        if len(y) < 200:
            continue
        # in its thickest place
        room = distance_transform_edt(np.pad(shown[y.min():y.max() + 1, x.min():x.max() + 1] == k, 1))[1:-1, 1:-1]
        if room.max() < 4:
            continue
        down, along = np.unravel_index(room.argmax(), room.shape)
        x, y, wide = x.min() + along, y.min() + down, draw.textlength(str(k), font=font) / 2 + 2
        draw.rectangle((x - wide, y - 10, x + wide, y + 10), fill=(0, 0, 0))
        draw.text((x, y), str(k), font=font, fill=(255, 255, 255), anchor='mm')
    return picture

def main(stem):
    v, f, color = load(Path(f'{stem}.glb'))
    face_normal, normal, area = normals(v, f)
    on = outside(v, f)
    patch = np.zeros(len(v), int)
    patch[on] = divide(v[on], (np.cumsum(on) - 1)[f[on[f].all(1)]], normal[on], color[on], area[on])
    patch[~on] = patch[on][cKDTree(v[on]).query(v[~on])[1]]
    np.savez_compressed(f'{stem}.patches.npz', v=v.astype(np.float32), f=f.astype(np.int32), patch=patch.astype(np.int16))
    with ThreadPoolExecutor(4) as pool:
        pictures = list(pool.map(lambda look: view(v, f, face_normal, color, patch, *look), LOOKS))
    for i in range(0, len(pictures), 2):
        sheet = Image.new('RGB', (2 * SIDE, SIDE))
        for k, picture in enumerate(pictures[i:i + 2]):
            sheet.paste(picture, (k * SIDE, 0))
        sheet.save(f'{stem}.patches-{i // 2 + 1}.png')
    print(json.dumps({'patches': int(patch.max())}))

if __name__ == '__main__':
    main(sys.argv[1])
