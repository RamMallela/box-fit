"""
The robot packing cell, in NumPy: the same environment as docs/robot.js, vectorized for training.
tests/robot.test.js checks the two agree, candidate for candidate and feature for feature.

Items arrive one at a time; the robot sees the current item and the next. Each legal placement
(inside the carton, at least 75% of the base supported, nothing on a fragile item) is a candidate
with 21 features. An item with no legal placement is diverted. An episode is a 60-item conveyor.
"""
import json, os
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view as windows

SPEC = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "items.json")))
L, W, H = SPEC["bin"]["l"], SPEC["bin"]["w"], SPEC["bin"]["h"]
MIN_SUPPORT = SPEC["min_support"]
CONVEYOR = SPEC["conveyor"]
ITEMS = SPEC["items"]
NF = len(SPEC["features"])
VOL = L * W * H


class Cell:
    def __init__(self, items):
        self.items = items
        self.height = np.zeros((L, W))
        self.fragile_top = np.zeros((L, W), dtype=bool)
        self.volume = 0.0
        self.t = 0
        self.placed = []

    @property
    def utilization(self):
        return self.volume / VOL

    def candidates(self):
        """Legal placements for the current item: (positions [n, 6] as x, y, z, l, w, rot; features [n, NF])."""
        item = self.items[self.t]
        nxt = self.items[self.t + 1] if self.t + 1 < len(self.items) else None
        hm, frag = self.height, self.fragile_top
        max_h, sum_h = hm.max(), hm.sum()
        P = np.pad(hm, 1, constant_values=H)  # walls count as full height
        pos, feats = [], []
        rots = [0] if item["a"] == item["b"] else [0, 1]
        for rot in rots:
            l, w, h = (item["b"], item["a"], item["h"]) if rot else (item["a"], item["b"], item["h"])
            if l > L or w > W or h > H:
                continue
            win = windows(hm, (l, w))
            z = win.max(axis=(2, 3))
            eq = win == z[..., None, None]
            support = eq.sum(axis=(2, 3))
            gap = (z[..., None, None] - win).sum(axis=(2, 3))
            on_fragile = (eq & windows(frag, (l, w))).any(axis=(2, 3)) & (z > 0)
            ok = (z + h <= H) & ~on_fragile & (support >= MIN_SUPPORT * l * w)
            xs, ys = np.nonzero(ok)
            if not len(xs):
                continue
            zz = z[xs, ys]
            # Perimeter strips just outside the footprint, from the padded map (P[i + 1, j + 1] = hm[i, j]).
            rows = windows(P, (1, w))[:, :, 0, :]   # rows[i, j] = P[i, j:j + w]
            cols = windows(P, (l, 1))[:, :, :, 0]   # cols[i, j] = P[i:i + l, j]
            left, right = rows[xs, ys + 1], rows[xs + l + 1, ys + 1]
            top, bottom = cols[xs + 1, ys], cols[xs + 1, ys + w + 1]
            contact = sum((s > zz[:, None]).sum(axis=1) for s in (left, right, top, bottom))
            # Neighbours inside the carton (walls are padded with H, and can't equal a top <= H... so mask them).
            tops = (zz + h)[:, None]
            inside_masks = [(xs - 1 >= 0)[:, None] & np.ones((1, w), bool), (xs + l < L)[:, None] & np.ones((1, w), bool),
                            (ys - 1 >= 0)[:, None] & np.ones((1, l), bool), (ys + w < W)[:, None] & np.ones((1, l), bool)]
            inside = sum(m.sum(axis=1) for m in inside_masks)
            flush = sum(((s == tops) & m).sum(axis=1) for s, m in zip((left, right, top, bottom), inside_masks))
            rough = sum((np.abs(s - tops) * m).sum(axis=1) for s, m in zip((left, right, top, bottom), inside_masks))
            wall = (xs == 0) * w + (xs + l == L) * w + (ys == 0) * l + (ys + w == W) * l
            n = len(xs)
            f = np.empty((n, NF))
            f[:, 0] = zz / H
            f[:, 1] = (zz + h) / H
            f[:, 2] = support[xs, ys] / (l * w)
            f[:, 3] = np.minimum(1, gap[xs, ys] / (l * w * h))
            f[:, 4] = contact / (2 * (l + w))
            f[:, 5] = wall / (2 * (l + w))
            f[:, 6] = (xs + l / 2) / L
            f[:, 7] = (ys + w / 2) / W
            f[:, 8] = np.maximum(max_h, zz + h) / H
            f[:, 9] = rot
            f[:, 10], f[:, 11], f[:, 12] = l / L, w / W, h / H
            f[:, 13] = 1.0 if item["fragile"] else 0.0
            f[:, 14] = self.volume / VOL
            f[:, 15] = sum_h / (L * W * H)
            f[:, 16] = max_h / H
            f[:, 17] = (nxt["a"] * nxt["b"] * nxt["h"]) / VOL if nxt else 0.0
            f[:, 18] = max(nxt["a"], nxt["b"]) / L if nxt else 0.0
            f[:, 19] = (((xs == 0) | (xs + l == L)).astype(float) + ((ys == 0) | (ys + w == W)).astype(float)) / 2
            f[:, 20] = (H - zz - h) / H if item["fragile"] else 0.0
            with np.errstate(invalid="ignore", divide="ignore"):
                f[:, 21] = np.where(inside > 0, flush / np.maximum(inside, 1), 0.0)
                f[:, 22] = np.where(inside > 0, rough / (np.maximum(inside, 1) * H), 0.0)
            if nxt and not item["fragile"]:
                f[:, 23] = ((max(nxt["a"], nxt["b"]) <= max(l, w)) & (min(nxt["a"], nxt["b"]) <= min(l, w)) & (zz + h + nxt["h"] <= H)).astype(float)
            else:
                f[:, 23] = 0.0
            pos.append(np.stack([xs, ys, zz, np.full(n, l), np.full(n, w), np.full(n, rot)], axis=1))
            feats.append(f)
        if not pos:
            return np.zeros((0, 6)), np.zeros((0, NF))
        return np.concatenate(pos), np.concatenate(feats)

    def place(self, p):
        x, y, z, l, w, rot = (int(v) for v in p)
        item = self.items[self.t]
        self.height[x:x + l, y:y + w] = z + item["h"]
        self.fragile_top[x:x + l, y:y + w] = item["fragile"]
        self.volume += l * w * item["h"]
        self.placed.append((item["id"], x, y, z, l, w, item["h"]))
        self.t += 1
        return l * w * item["h"] / VOL

    def divert(self):
        self.t += 1

    @property
    def done(self):
        return self.t >= len(self.items)


def sequence(rng, n=CONVEYOR):
    return [ITEMS[i] for i in rng.integers(0, len(ITEMS), n)]


def run(cell, pick):
    """Plays a whole conveyor with pick(positions, features) -> index. Returns utilization."""
    while not cell.done:
        pos, f = cell.candidates()
        if len(pos):
            cell.place(pos[pick(pos, f)])
        else:
            cell.divert()
    return cell.utilization


def lowest(pos, f):
    return int(np.lexsort((pos[:, 1], pos[:, 0], pos[:, 2]))[0])


def bestfit(pos, f):
    top = pos[:, 2] + f[:, 12] * H
    # Lowest top, then most contact; first in enumeration order on ties (as in docs/robot.js).
    order = np.lexsort((np.arange(len(pos)), -f[:, 4], np.round(top, 9)))
    return int(order[0])
