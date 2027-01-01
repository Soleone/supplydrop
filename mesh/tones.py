"""Colors as brightness and hue (OKLab), and giving a mesh the colors of its picture: the mesh models mostly come
out darker, and drift to other hues."""
import numpy as np

LMS = np.array([[.4122214708, .2119034982, .0883024619], [.5363325363, .6806995451, .2817188376],
                [.0514459929, .1073969566, .6299787005]])
LAB = np.array([[.2104542553, 1.9779984951, .0259040371], [.793617785, -2.428592205, .7827717662],
                [-.0040720468, .4505937099, -.808675766]])
# Pictures and meshes are compared at this many cells across. Finer than this they never line up.
CELLS = 96
# How many cells apart the same stripe or spot can be in both.
REACH = 2
# The picture is lit, so a place in it may be this much brighter or darker without being painted so.
SHADE = .05


def oklab(srgb):
    linear = np.where(srgb <= .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)
    return np.cbrt(linear @ LMS) @ LAB


def from_oklab(lab):
    linear = np.clip((lab @ np.linalg.inv(LAB)) ** 3 @ np.linalg.inv(LMS), 0, 1)
    return np.where(linear <= .0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - .055)


def seen_from(points, yaw, pitch, near):
    """The cell and the nearness of every point for someone who stands in front of the mesh, turned by yaw and
    looking down by pitch, and how large the mesh is to them, before it fills the grid. With a higher near they stand
    closer, for more perspective."""
    right = np.array([np.cos(yaw), np.sin(yaw), 0])
    away = np.array([-np.sin(yaw) * np.cos(pitch), np.cos(yaw) * np.cos(pitch), -np.sin(pitch)])
    depth = points @ away
    across = points @ np.stack([right, np.cross(right, away)], 1)
    size = np.ptp(across, 0).max()
    across /= (1 + near * (depth - depth.mean()))[:, None]
    low, high = across.min(0), across.max(0)
    column, up = ((across - (low + high) / 2) / (high - low).max() * (CELLS - 1) + CELLS / 2).astype(int).T
    return (CELLS - 1 - up).clip(0, CELLS - 1) * CELLS + column, depth, size


def average(cells, values):
    """The mean of the values in every cell, and which cells have any."""
    count = np.bincount(cells, minlength=CELLS * CELLS)
    sums = np.stack([np.bincount(cells, column, CELLS * CELLS) for column in values.T], 1)
    return sums / np.maximum(count, 1)[:, None], count > 0


def chroma(lab):
    return np.hypot(*lab[:, 1:].T)


def framed(picture):
    """A cutout (0 to 1, RGBA, top row first) on the same grid: the color of every cell, and which cells it covers."""
    rows, columns = np.nonzero(picture[:, :, 3] > .8)
    middle, size = [(axis.min() + axis.max()) / 2 for axis in (rows, columns)], max(np.ptp(rows), np.ptp(columns))
    row, column = (((axis - center) / size * (CELLS - 1) + CELLS / 2).astype(int) for axis, center in zip((rows, columns), middle))
    return average(row * CELLS + column, oklab(picture[rows, columns, :3]))


def lined_up(points, lab, colors, covered, around):
    """How much mesh and picture overlap from the view where they match best, up to around degrees to either
    side of the front, with the mesh's color in every cell and where on it that is."""
    def look(view):
        cells, depth, size = seen_from(points, *view)
        # Seen end on, a sword is like anything narrow. Nobody draws it that way.
        if size < .65:
            return 0, 0, None, None, None
        nearest = np.full(CELLS * CELLS, np.inf)
        np.minimum.at(nearest, cells, depth)
        front = depth < nearest[cells] + .03
        values, has = average(cells[front], np.c_[lab[front], points[front]])
        ours, spots = values[:, :3], values[:, 3:]
        both = has & covered
        overlap = both.sum() / (has | covered).sum()
        # Many things have the same outline from several sides. Light and dark tell them apart.
        a, b = ours[both, 0], colors[both, 0]
        alike = np.corrcoef(a, b)[0, 1] if len(a) > 50 and min(np.ptp(a), np.ptp(b)) > 1e-6 else 0
        return overlap + .3 * alike, overlap, ours, spots, both
    score = lambda view: look(view)[0]
    views = [(yaw, pitch, near) for near in (0, .5) for pitch in (0, .3, .6) for yaw in np.radians(range(-around, around + 1, 15))]
    starts, best = sorted(views, key=score)[-4:], []
    for view in starts:
        now = score(view)
        for step in (.12, .05, .02):
            for _ in range(4):
                tries = [(view[0] + yaw * step, view[1] + pitch * step, min(max(view[2] + near * step * 2, 0), .9))
                         for yaw, pitch, near in np.r_[np.eye(3), -np.eye(3)]]
                found = max(tries, key=score)
                if score(found) <= now:
                    break
                view, now = found, score(found)
        best.append((now, view))
    return look(max(best)[1])[1:]


def closest(aim, colors, both):
    """For every cell that mesh and picture share, the color of the picture nearby that is most like what it should be.
    Stripes and spots never line up exactly, and a yellow one beside green would turn green."""
    at, found, least = np.flatnonzero(both), np.zeros_like(aim), np.full(len(aim), np.inf)
    for down, aside in np.ndindex(REACH * 2 + 1, REACH * 2 + 1):
        beside = (at + (down - REACH) * CELLS + aside - REACH).clip(0, CELLS * CELLS - 1)
        off = np.where(both[beside], ((colors[beside] - aim) ** 2).sum(1), np.inf)
        closer = off < least
        found[closer], least[closer] = colors[beside[closer]], off[closer]
    return found


def around_each(values, both):
    """The mean of the values of shared cells over those within REACH of each."""
    spread = np.zeros((CELLS * CELLS, 2))
    spread[both] = np.c_[values, np.ones(len(values))]
    spread = np.pad(spread.reshape(CELLS, CELLS, 2), ((REACH, REACH), (REACH, REACH), (0, 0)))
    sums = sum(np.roll(spread, shift, (0, 1)) for shift in np.ndindex(REACH * 2 + 1, REACH * 2 + 1))[REACH * 2:, REACH * 2:]
    return np.divide(*sums.reshape(-1, 2)[both].T)


def placed(points):
    """A function that puts places on a mesh with these points into a box from -.5 to .5."""
    middle, size = (points.min(0) + points.max(0)) / 2, np.ptp(points, 0).max()
    return lambda places: (places - middle) / size


def by_place(at, spots, light, off):
    """How much brighter each place becomes, by how bright it is, learned from what is nearest to it: off, at these spots of this
    brightness. at: all places on the mesh. Returns a function of places and their brightness."""
    shape, levels = 25, np.linspace(0, 1, 8)
    inside = lambda p: (p + .5).clip(0, 1) * (shape - 1)
    cell = lambda p: np.minimum(inside(p).astype(int), shape - 2)
    corners = np.array(list(np.ndindex(2, 2, 2)))
    used = np.unique((cell(at)[:, None] + corners).reshape(-1, 3) @ [shape * shape, shape, 1])
    nodes = np.stack([used // shape ** 2, used // shape % shape, used % shape], 1) / (shape - 1) - .5
    alike = np.exp(-(levels[:, None] - light) ** 2 / (2 * .08 ** 2))
    table = np.zeros((shape ** 3, len(levels)))
    for part in np.array_split(np.arange(len(used)), len(used) // 500 + 1):
        far = ((nodes[part, None] - spots) ** 2).sum(2)
        near = 1 / (1 + far / .06 ** 2) ** 2
        table[used[part]] = (near * off) @ alike.T / (near @ alike.T + .01)
    table = np.sign(table) * np.maximum(abs(table) - SHADE, 0)

    def more(places, brightness):
        low = cell(places)
        within = inside(places) - low
        level = brightness.clip(0, 1) * (len(levels) - 1)
        step = np.minimum(level.astype(int), len(levels) - 2)
        out = np.zeros(len(places))
        for corner in corners:
            row = (low + corner) @ [shape * shape, shape, 1]
            share = np.where(corner, within, 1 - within).prod(1)
            out += share * (table[row, step] * (step + 1 - level) + table[row, step + 1] * (level - step))
        return out
    return more


def compared(points, mesh, picture, around):
    """Colors of the mesh, and those of the picture where they line up, where on the mesh that is, how well they do, the whole picture and where both have
    something, and a function from brightness in the mesh to brightness in the picture. points are the mesh's vertices, facing -Y up to around degrees to either
    side, and mesh their colors. picture is the cutout they were made from."""
    some = np.random.default_rng(0).permutation(len(points))[:80_000]
    points = placed(points)(points[some])
    lab = oklab(mesh[some])
    colors, covered = framed(picture)
    overlap, shown, spots, both = lined_up(points, lab, colors, covered, around)

    # The darkest of the mesh becomes as dark as the darkest of the picture, and so on up.
    # Slopes are limited so that no detail is flattened or blown up.
    steps = np.linspace(.03, .97, 9)
    ours, theirs = shown[both], colors[both]
    dark, target = np.quantile(ours[:, 0], steps), np.quantile(theirs[:, 0], steps)
    knots = np.linspace(0, 1, 101)
    slope = np.clip(np.diff(np.interp(knots, dark, target)), .006, .02)
    light = np.concatenate([[0], np.cumsum(slope)])
    light += (target - np.interp(dark, knots, light)).mean()
    return lab, ours, theirs, spots[both], overlap, (colors, both), lambda brightness: np.interp(brightness, knots, light)


def tinting(points, mesh, picture):
    """Like matching, for a mesh whose paint is good apart from its tints: gold too green, skin too red. Every tint is
    turned and strengthened as one, so lines, scales and wear stay as they were painted."""
    _, ours, theirs, _, _, _, lighten = compared(points, mesh, picture, 75)
    tint = lambda lab: (lab[:, 1] + 1j * lab[:, 2]) / (lab[:, 0] + .08)
    mine, wanted = tint(ours), tint(theirs)
    # Far from alike means that they show different things.
    pair = (abs(mine) > .02) & (abs(wanted) > .02) & (abs(np.angle(wanted * mine.conj())) < np.pi / 4)
    mine, wanted = mine[pair], wanted[pair]

    def match(srgb):
        codes, back = np.unique((srgb * 63).round().astype(int) @ [1, 64, 4096], return_inverse=True)
        some = tint(oklab(np.stack([codes % 64, codes // 64 % 64, codes // 4096], 1) / 63))
        change = np.concatenate([
            (near @ (wanted / mine / abs(wanted / mine)) + 5) / (near.sum(1) + 5) * (near @ abs(wanted) + .5) / (near @ abs(mine) + .5)
            for part in np.array_split(some, len(some) // 5000 + 1)
            for near in [np.exp(-abs(part[:, None] - mine) ** 2 / (2 * .05 ** 2))]])
        lab = oklab(srgb)
        turned = tint(lab) * change[back.reshape(-1)]
        light = lighten(lab[:, 0])
        return from_oklab(np.stack([light, turned.real * (light + .08), turned.imag * (light + .08)], 1))
    return match


def matching(points, mesh, picture):
    """A function that turns colors at places of the mesh into the picture's, learned from where the two line up."""
    # Mesh models turn some animals and props sideways or away.
    lab, ours, theirs, spots, overlap, shared, lighten = compared(points, mesh, picture, 180)
    # How far each color is from what it lands on in the picture, as far as they line up. Where they don't,
    # they show other parts, whose averages say nothing. The most vivid color is about the same in both.
    trust = np.clip((overlap - .7) / .15, 0, 1)
    average_strength = chroma(theirs).mean() / max(chroma(ours).mean(), 1e-3)
    vivid = [np.quantile(chroma(some), .95) for some in (oklab(picture[picture[:, :, 3] > .8][:, :3]), lab)]
    strength = np.clip(trust * average_strength + (1 - trust) * vivid[0] / max(vivid[1], 1e-3), .6, 1.6)

    aim = np.c_[lighten(ours[:, 0]), ours[:, 1:] * strength]
    off = closest(aim, *shared) - ours * strength
    # Silver fur beside a white skull is as bright as the skull, but may be drawn as dark as coal.
    off[:, 0] = around_each(theirs[:, 0] - aim[:, 0], shared[1])

    def shift(lab):
        near = np.exp(-(((lab[:, None] - ours) * [1, 2, 2]) ** 2).sum(2) / (2 * .035 ** 2))
        return trust * near @ off / (near.sum(1)[:, None] + 5)
    place = placed(points)
    brighten = by_place(place(points[::10]), spots, ours[:, 0], trust * (off[:, 0] - shift(ours)[:, 0]))
    # Averages are paler than what they are made of.
    hues = ours[:, 1:] * strength + shift(ours)[:, 1:]
    spread = np.clip(theirs[:, 1:].std(0).max() / max(hues.std(0).max(), 1e-3), 1, 1.4) ** trust
    center = hues.mean(0)

    def recolor(srgb):
        # Colors this close move alike.
        codes, back = np.unique((srgb * 63).round().astype(int) @ [1, 64, 4096], return_inverse=True)
        some = oklab(np.stack([codes % 64, codes // 64 % 64, codes // 4096], 1) / 63)
        shifts = np.concatenate([shift(part) for part in np.array_split(some, len(some) // 5000 + 1)])
        lab = oklab(srgb)
        shifts = shifts[back.reshape(-1)]
        lab[:, 1:] = (lab[:, 1:] * strength + shifts[:, 1:] - center) * spread + center
        lab[:, 0] = lighten(lab[:, 0]) + shifts[:, 0]
        return lab

    # Stripes never line up exactly and fade into what is beside them. The most vivid colors get back what that took.
    top = np.quantile(chroma(recolor(from_oklab(lab))), .95)
    lift = np.clip(vivid[0] / max(top, 1e-3), 1, 1.5) - 1

    def match(srgb, places):
        lab = recolor(srgb)
        lab[:, 0] += brighten(place(places), oklab(srgb)[:, 0])
        lab[:, 1:] *= 1 + lift * np.clip(chroma(lab) / max(top, 1e-3), 0, 1)[:, None] ** 2
        return from_oklab(lab)
    return match
