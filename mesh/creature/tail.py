"""Follows a thin tail along the skin, so one that hangs beside a thigh is told apart from it."""
import heapq, numpy as np

class Skin:
    """A mesh with its texture seams closed, on which distances are measured."""
    def __init__(self, v, f):
        self.p, spot = np.unique(np.round(v, 5), axis=0, return_inverse=True)
        self.spot = spot.ravel()
        self.near = [{} for _ in self.p]
        edges = self.spot[f][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
        for (a, b), long in zip(edges.tolist(), np.linalg.norm(self.p[edges[:, 0]] - self.p[edges[:, 1]], axis=1).tolist()):
            self.near[a][b] = self.near[b][a] = long

    def tail(self, tip):
        """The line through the middle of the tail that ends there, from where it grows out of the body, and how far each point of the skin is from its tip."""
        away = np.full(len(self.p), np.inf)
        start = np.linalg.norm(self.p - tip, axis=1).argmin()
        away[start] = 0
        todo = [(0, start)]
        while todo:
            d, i = heapq.heappop(todo)
            if d > away[i]:
                continue
            for j, step in self.near[i].items():
                if d + step < away[j]:
                    away[j] = d + step
                    heapq.heappush(todo, (d + step, j))
        line = [self.p[start]]
        for a in np.arange(STEP, 1.5, STEP):
            ring = self.p[(away >= a) & (away < a + 2 * STEP)]
            if len(ring) < 3 or np.linalg.norm(ring - np.median(ring, 0), axis=1).max() > 0.1:
                break
            line.append(ring.mean(0))
        return np.array(line[::-1]), away

STEP = 0.01
