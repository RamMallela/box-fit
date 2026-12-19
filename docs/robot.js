// Robot packing: online 3D bin packing, the problem a packing robot faces.
//
// Items arrive on a conveyor one at a time. The robot sees the current item and the next one,
// and must place each item before it sees the rest: no reordering, no repacking. An item with
// no legal placement is diverted to the next station, and the conveyor moves on. An episode is
// one conveyor of CONVEYOR items; the score is how full the carton ends up. The carton is
// tracked as a heightmap on a 1-inch grid. A placement is legal if the item fits inside the
// carton, at least 75% of its base rests on the surface below it (MIN_SUPPORT, as on the pack
// page), and nothing is set on top of a fragile item. Items keep their resting orientation
// (largest face down, or upright for this-side-up goods) and may turn 90 degrees in plane.
//
// Every legal placement is a candidate, described by a feature vector. A policy scores the
// candidates and picks one: the hand-written heuristics below, or the learned policy trained
// with deep reinforcement learning (training/robot/). The environment here and in
// training/robot/env.py must agree exactly; tests/robot.test.js checks it.

import { CATALOG } from "./lab.js?v=3.6.0";
import { rng } from "./packer.js?v=3.6.0";
import { classOf } from "./protection.js?v=3.6.0";

/** The carton the robot packs: the largest on the pack page, on a 1-inch grid. */
export const BIN = { l: 24, w: 18, h: 18 };
export const MIN_SUPPORT = 0.75;
export const LOOKAHEAD = 1;
export const CONVEYOR = 60;

/**
 * The conveyor's items: every catalog product, resting on its largest face (or upright), with
 * sides rounded up to whole inches for the grid. a, b: footprint; h: height.
 */
export const ITEMS = CATALOG.map((p, i) => {
  const [s, m, l] = [p.l, p.w, p.h].sort((x, y) => x - y);
  const up = !!p.upright;
  const a = Math.ceil(up ? Math.max(p.l, p.w) : l), b = Math.ceil(up ? Math.min(p.l, p.w) : m), h = Math.ceil(up ? p.h : s);
  return { id: i, sku: p.sku, name: p.name, a, b, h, weight: p.weight, fragile: classOf(p) === "fragile", upright: up };
});

/** A seeded conveyor: items drawn uniformly from the catalog. */
export function sequence(seed, n = CONVEYOR) {
  const random = rng(seed);
  return Array.from({ length: n }, () => ITEMS[Math.floor(random() * ITEMS.length)]);
}

/** A fresh robot cell: empty heightmap, nothing fragile on top. */
export function newState(bin = BIN) {
  return { bin, height: new Float64Array(bin.l * bin.w), fragileTop: new Uint8Array(bin.l * bin.w), placed: [], volume: 0 };
}

export const FEATURES = [
  "z", "top", "support", "gap", "contact", "wall", "x", "y", "max_after", "rotated",
  "len", "wid", "hgt", "fragile", "fill", "mean_height", "max_height", "next_volume", "next_long", "corner", "blocked_above_fragile",
  "flush", "roughness", "next_fits_on_top",
];

/**
 * Every legal placement of item for the current state, with its features.
 * Enumeration order is fixed (rotation, then x, then y) so both implementations agree.
 * Returns [{ x, y, z, l, w, rot, f: Float64Array }].
 */
export function candidates(state, item, next = null) {
  const { bin, height, fragileTop } = state;
  const L = bin.l, W = bin.w, H = bin.h;
  const out = [];
  const at = (i, j) => (i < 0 || j < 0 || i >= L || j >= W ? H : height[i * W + j]); // walls count as full height
  let maxH = 0, sumH = 0;
  for (let k = 0; k < height.length; k++) { if (height[k] > maxH) maxH = height[k]; sumH += height[k]; }
  const vol = L * W * H;
  const nextVol = next ? (next.a * next.b * next.h) / vol : 0;
  const nextLong = next ? Math.max(next.a, next.b) / L : 0;
  const rots = item.a === item.b ? [0] : [0, 1];
  for (const rot of rots) {
    const l = rot ? item.b : item.a, w = rot ? item.a : item.b, h = item.h;
    if (l > L || w > W || h > H) continue;
    for (let x = 0; x + l <= L; x++) {
      for (let y = 0; y + w <= W; y++) {
        let z = 0;
        for (let i = x; i < x + l; i++) for (let j = y; j < y + w; j++) if (height[i * W + j] > z) z = height[i * W + j];
        if (z + h > H) continue;
        let support = 0, gap = 0, onFragile = false;
        for (let i = x; i < x + l; i++) for (let j = y; j < y + w; j++) {
          const c = height[i * W + j];
          if (c === z) { support++; if (z > 0 && fragileTop[i * W + j]) onFragile = true; }
          gap += z - c;
        }
        if (onFragile || support < MIN_SUPPORT * l * w) continue;
        // Contact: share of the item's perimeter cells where a wall or a neighbour rises above its base.
        let contact = 0, wall = 0, inside = 0, flush = 0, rough = 0;
        const perim = 2 * (l + w), top = z + h;
        // Neighbours inside the carton: is the new top flush with them, and how uneven is the step?
        const side = (i, j) => { const n = height[i * W + j]; inside++; if (n === top) flush++; rough += Math.abs(n - top); };
        for (let j = y; j < y + w; j++) {
          for (const i of [x - 1, x + l]) {
            if (i < 0 || i >= L) { wall++; contact++; } else { if (at(i, j) > z) contact++; side(i, j); }
          }
        }
        for (let i = x; i < x + l; i++) {
          for (const j of [y - 1, y + w]) {
            if (j < 0 || j >= W) { wall++; contact++; } else { if (at(i, j) > z) contact++; side(i, j); }
          }
        }
        const f = new Float64Array(FEATURES.length);
        f[0] = z / H; f[1] = (z + h) / H; f[2] = support / (l * w); f[3] = Math.min(1, gap / (l * w * h));
        f[4] = contact / perim; f[5] = wall / perim; f[6] = (x + l / 2) / L; f[7] = (y + w / 2) / W;
        f[8] = Math.max(maxH, z + h) / H; f[9] = rot; f[10] = l / L; f[11] = w / W; f[12] = h / H; f[13] = item.fragile ? 1 : 0;
        f[14] = state.volume / vol; f[15] = sumH / (L * W * H); f[16] = maxH / H; f[17] = nextVol; f[18] = nextLong;
        // How many walls it touches (0, 1 or 2 of the 2 axes), and, for a fragile item, the space
        // above it that nothing can use any more.
        f[19] = ((x === 0 || x + l === L ? 1 : 0) + (y === 0 || y + w === W ? 1 : 0)) / 2;
        f[20] = item.fragile ? (H - z - h) / H : 0;
        f[21] = inside ? flush / inside : 0;
        f[22] = inside ? rough / (inside * H) : 0;
        // Could the next item sit squarely on top of this one? (Not on a fragile item.)
        f[23] = next && !item.fragile && Math.max(next.a, next.b) <= Math.max(l, w) && Math.min(next.a, next.b) <= Math.min(l, w) && top + next.h <= H ? 1 : 0;
        out.push({ x, y, z, l, w, h, rot, f });
      }
    }
  }
  return out;
}

/** Places an item at a candidate, updating the heightmap. */
export function place(state, item, c) {
  const { bin, height, fragileTop } = state;
  for (let i = c.x; i < c.x + c.l; i++) for (let j = c.y; j < c.y + c.w; j++) {
    height[i * bin.w + j] = c.z + c.h;
    fragileTop[i * bin.w + j] = item.fragile ? 1 : 0;
  }
  state.volume += c.l * c.w * c.h;
  state.placed.push({ ...item, x: c.x, y: c.y, z: c.z, l: c.l, w: c.w, h: c.h });
}

export const utilization = (state) => state.volume / (state.bin.l * state.bin.w * state.bin.h);

/* ---------- Policies: each picks an index into the candidate list ---------- */

const argBest = (cands, better) => cands.reduce((bi, c, i) => (better(c, cands[bi]) ? i : bi), 0);
export const HEURISTICS = {
  /** Deepest bottom-left: the lowest spot, then the back-left corner. The standard heuristic. */
  lowest: { label: "Lowest first", pick: (cands) => argBest(cands, (a, b) => a.z < b.z || (a.z === b.z && (a.x < b.x || (a.x === b.x && a.y < b.y)))) },
  /** Heightmap best fit: keep the stack as low as possible, then hug walls and neighbours. */
  bestfit: { label: "Best fit", pick: (cands) => argBest(cands, (a, b) => a.z + a.h < b.z + b.h || (a.z + a.h === b.z + b.h && a.f[4] > b.f[4])) },
};

/** The learned policy: an MLP that scores each candidate's features; the highest score wins. */
export function createPolicy(m) {
  const layers = m.layers.map((L) => ({ W: L.W.map((r) => Float64Array.from(r)), b: Float64Array.from(L.b), act: L.act }));
  const score = (x) => {
    let h = x;
    for (const L of layers) {
      const o = new Float64Array(L.b.length);
      for (let j = 0; j < o.length; j++) {
        let s = L.b[j];
        const w = L.W[j];
        for (let i = 0; i < h.length; i++) s += w[i] * h[i];
        o[j] = L.act === "tanh" ? Math.tanh(s) : s;
      }
      h = o;
    }
    return h[0];
  };
  const pick = (cands) => {
    let bi = 0, bs = -Infinity;
    cands.forEach((c, i) => { const s = score(c.f); if (s > bs) { bs = s; bi = i; } });
    return bi;
  };
  return { label: "Learned policy", pick, score, info: { trained: m.trained, eval: m.eval } };
}

/** Runs one policy over a conveyor. Items with no legal placement are diverted. Returns the final state and each step. */
export function run(policy, items, { bin = BIN, onStep } = {}) {
  const state = newState(bin);
  const steps = [];
  let diverted = 0;
  for (let t = 0; t < items.length; t++) {
    const cands = candidates(state, items[t], items[t + 1] ?? null);
    const c = cands.length ? cands[policy.pick(cands, state, items[t])] : null;
    if (c) place(state, items[t], c); else diverted++;
    steps.push({ item: items[t], c });
    onStep?.(state, steps[steps.length - 1]);
  }
  return { state, steps, utilization: utilization(state), count: state.placed.length, diverted };
}
