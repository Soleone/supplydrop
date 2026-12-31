"""A long thin body without legs, whatever it is, laid out straight along the middle its skeleton found, so that it moves as a snake does:
in waves that follow its head, with its front raised and its skull level."""
import numpy as np
from reptile import Rig, snake_clips
from straighten import LENGTH, along, resample, smooth, unit
# its clips by the names that every creature has
CLIPS = dict(Idle='Idle', Slither='Crawl', Dash='Dash', Strike='Attack', Rear='Threat', Hit='Hit', Death='Death')
# where the skull may end, as shares of the length
NECK = 0.09, 0.14

def middle(a):
    """The joints from the snout to the tip of the tail, or None when it isn't much longer than thick."""
    if a.head is None or a.tail is None:
        return None
    head, tail = a.path(a.head), a.path(a.tail)
    meet = [k for k in head if k in tail][-1]
    tail = tail[tail.index(meet) + 1:]
    line = a.at[head[head.index(meet):][::-1] + tail]
    # one with a forked tail ends between its tips
    fork = next((i for i, k in enumerate(tail) if i > len(tail) / 2 and len(a.kids[k]) > 1), None)
    if fork is not None:
        tips = [k for k in a.below(tail[fork]) if not a.kids[k]]
        line = np.r_[line[:len(line) - len(tail) + fork + 1], [a.at[tips].mean(0)]]
    thick = np.median(np.min([np.linalg.norm(a.v - p, axis=1) for p in line], 0))
    return line if np.linalg.norm(np.diff(line, axis=0), axis=1).sum() > 10 * thick else None

def laid_out(a, f, line, jaw):
    """Its rig, straight and on its belly."""
    v = a.v
    line = resample(line, 121)
    lo, hi = (int(k * 120) for k in NECK)
    # through the middle of its skin, but the skull is one bone and keeps its shape
    for _ in range(3):
        line = resample(smooth(line, 6), 121)
        s, x, z, whole = along(v, line, False)
        side = unit(np.cross(unit(smooth(np.gradient(line, axis=0), 3)), [0, 0, 1.0]))
        for i, at in enumerate(np.linspace(0, whole, 121)):
            near = abs(s - at) < 0.012 * whole
            if i > hi and near.sum() > 8:
                line[i] += 0.7 * (np.percentile(x[near], [3, 97]).mean() * side[i] + np.percentile(z[near], [3, 97]).mean() * np.array([0, 0, 1.0]))
    skull = line[:lo + 2]
    centre = skull.mean(0)
    way = np.linalg.svd(skull - centre)[2][0]
    line[:lo + 2] = centre + ((skull - centre) @ way)[:, None] * way
    line = resample(smooth(line, 4), 121)
    hinge = a.at[jaw] if jaw is not None else line[lo]
    s, x, z, _ = along(np.r_[v, [hinge]], line, False)
    big = LENGTH / np.ptp(s[:-1])
    p = np.c_[x, s - s[:-1].min(), z] * big
    u = np.linspace(0, LENGTH, 61)
    slices = [np.flatnonzero(abs(p[:-1, 1] - at) < 0.015 * LENGTH) for at in u]
    level = lambda q: np.array([np.percentile(p[i, 2], q) for i in slices])
    floor = smooth(level(0.5)[:, None], 2)[:, 0]
    floor[:lo // 2 + 2] = floor[lo // 2 + 2]
    p[:, 2] -= np.interp(p[:, 1], u, floor)
    low, high = level(3), level(97)
    half = np.array([np.percentile(abs(p[i, 0]), 85) for i in slices])
    neck = lo // 2 + int(half[lo // 2:hi // 2 + 2].argmin())
    p[:, 1] -= LENGTH / 2
    mid = (low + high) / 2
    d = dict(y=u - LENGTH / 2, half=half, mid=mid, belly=low, head=np.array([0, u[neck] - LENGTH / 2, mid[neck]]))
    return Rig(d, dict(v=p[:-1], f=f, hinge=p[-1], jaw=a.w[:, jaw] if jaw is not None else 0), 'snake')

def build(a, f, line, jaw):
    """Its rig and its clips, with those that go on forever."""
    rig = laid_out(a, f, line, jaw)
    clips = {CLIPS[name]: clip for name, clip in snake_clips(rig, 42, (0.07, 0.07)).items() if name in CLIPS}
    loops = ['Idle', 'Crawl', 'Dash']
    for name in loops[1:]:
        A, P, speed, slip = clips[name]
        clips[name] = np.r_[A, A[:1]], np.r_[P, P[:1]], speed, slip
    return rig, {name: (np.array(A), np.array(P), speed, slip) for name, (A, P, speed, slip) in clips.items()}, loops
