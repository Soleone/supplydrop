"""Which measure of a mesh its real size is about. Runs in Blender and in the TRELLIS env."""
import numpy as np


def longest_side(points):
    """Along the world's axes or, where that box is tighter, the mesh's own: a spear often stands diagonally."""
    centered = points - points.mean(0)
    own = centered @ np.linalg.svd(centered.T @ centered)[0]
    return max(min((np.ptp(points, 0), np.ptp(own, 0)), key=np.prod))


def growth(kind, before, after):
    """How much larger a mesh's size has to be after a change, for the rest of it to stay as big as it was."""
    before, after = (np.ptp(points[:, 2]) if kind == "character" else longest_side(points) for points in (before, after))
    # Rebuilding moves everything a little.
    return round(float(after / before), 4) if abs(after / before - 1) > .01 else 1
