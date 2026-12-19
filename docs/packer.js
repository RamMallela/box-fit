// Box Fit packing engine. No dependencies; runs in the browser, in a web worker and in Node.
//
// Units: inches and pounds. Coordinates: x runs along the carton's length,
// y along its width (front to back), z is height (up).
//
// Placement uses extreme points: every placed item opens candidate corners
// (to its right, behind it, on top of it, plus those corners slid back toward
// the walls), and each item goes into the lowest, rear-most, left-most corner
// where it fits, overlaps nothing and is properly supported.
//
// On top of that sit three strategies:
//   listed   pack in the order given (a pick cart)
//   largest  sort by volume, biggest first
//   search   try several sorting rules, then a local search over the item order

const EPS = 1e-6;

/** Common corrugated carton sizes (inside dimensions, inches), including two cubes packers keep for cushioned fragile goods. */
export const CARTONS = [
  { name: "6 × 6 × 6", l: 6, w: 6, h: 6 },
  { name: "8 × 6 × 4", l: 8, w: 6, h: 4 },
  { name: "9 × 6 × 3", l: 9, w: 6, h: 3 },
  { name: "10 × 8 × 4", l: 10, w: 8, h: 4 },
  { name: "10 × 8 × 6", l: 10, w: 8, h: 6 },
  { name: "12 × 9 × 4", l: 12, w: 9, h: 4 },
  { name: "12 × 10 × 8", l: 12, w: 10, h: 8 },
  { name: "12 × 12 × 12", l: 12, w: 12, h: 12 },
  { name: "14 × 10 × 6", l: 14, w: 10, h: 6 },
  { name: "14 × 14 × 14", l: 14, w: 14, h: 14 },
  { name: "16 × 12 × 8", l: 16, w: 12, h: 8 },
  { name: "16 × 16 × 16", l: 16, w: 16, h: 16 },
  { name: "18 × 14 × 10", l: 18, w: 14, h: 10 },
  { name: "20 × 16 × 12", l: 20, w: 16, h: 12 },
  { name: "24 × 18 × 12", l: 24, w: 18, h: 12 },
  { name: "24 × 18 × 18", l: 24, w: 18, h: 18 },
];

/** UPS and FedEx divide L × W × H (inches) by 139 to get dimensional weight. */
export const DIM_DIVISOR = 139;
/** Share of an item's base that must rest on something when it isn't on the floor. */
export const MIN_SUPPORT = 0.75;
/** An item may only rest on items weighing at least this share of its own weight. */
export const CRUSH_RATIO = 0.5;
/** Most single-wall cartons are rated to about 50 lb of contents. */
export const MAX_WEIGHT = 50;

export const vol = (b) => b.l * b.w * b.h;
const byVolume = (a, b) => vol(b) - vol(a) || Math.max(b.l, b.w, b.h) - Math.max(a.l, a.w, a.h) || b.weight - a.weight || a.uid - b.uid;

/** Sorting rules the search strategy tries before searching. */
export const RULES = {
  volume: { label: "biggest volume first", order: (items) => [...items].sort(byVolume) },
  weight: { label: "heaviest first", order: (items) => [...items].sort((a, b) => b.weight - a.weight || byVolume(a, b)) },
  footprint: {
    label: "widest base first",
    order: (items) => [...items].sort((a, b) => maxFootprint(b) - maxFootprint(a) || byVolume(a, b)),
  },
  length: {
    label: "longest side first",
    order: (items) => [...items].sort((a, b) => Math.max(b.l, b.w, b.h) - Math.max(a.l, a.w, a.h) || byVolume(a, b)),
  },
  listed: { label: "the order listed", order: (items) => [...items] },
};

export const STRATEGIES = {
  search: {
    label: "Search",
    description: "Tries five sorting rules (including the two other strategies), then searches over hundreds of item orders when none of them fit.",
  },
  largest: {
    label: "Largest first",
    description: "Sorts by volume, biggest first, and places each item in the lowest open corner.",
  },
  listed: {
    label: "Pick order",
    description: "Places items in the order they're listed, the way a packer handed items off a pick cart would.",
  },
};

function maxFootprint(i) {
  return orientations(i).reduce((m, [l, w]) => Math.max(m, l * w), 0);
}

/** Expands order lines ({name, l, w, h, weight, qty, upright, fragile}) into one entry per unit. */
export function expand(lines) {
  const items = [];
  lines.forEach((line, lineIndex) => {
    for (let n = 0; n < (line.qty ?? 1); n++) {
      const { qty, ...rest } = line;
      items.push({ ...rest, line: lineIndex, uid: items.length });
    }
  });
  return items;
}

/** The distinct ways an item can sit. Upright items may only spin around the vertical axis. */
export function orientations(item) {
  const { l, w, h } = item;
  const all = item.upright
    ? [[l, w, h], [w, l, h]]
    : [[l, w, h], [w, l, h], [l, h, w], [h, l, w], [w, h, l], [h, w, l]];
  const seen = new Set();
  return all.filter(([a, b, c]) => {
    const key = `${a},${b},${c}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const overlaps = (a, b) =>
  a.x < b.x + b.l - EPS && b.x < a.x + a.l - EPS &&
  a.y < b.y + b.w - EPS && b.y < a.y + a.w - EPS &&
  a.z < b.z + b.h - EPS && b.z < a.z + a.h - EPS;

/** Checks support, fragile and crush rules for a box at its position. Returns true if it may rest there. */
function restsSafely(box, weight, placed) {
  if (box.z < EPS) return true;
  let area = 0;
  for (const p of placed) {
    if (Math.abs(p.z + p.h - box.z) > EPS) continue;
    const dx = Math.min(box.x + box.l, p.x + p.l) - Math.max(box.x, p.x);
    const dy = Math.min(box.y + box.w, p.y + p.w) - Math.max(box.y, p.y);
    if (dx <= EPS || dy <= EPS) continue;
    if (p.fragile) return false;
    if (p.weight < CRUSH_RATIO * weight - EPS) return false;
    area += dx * dy;
  }
  return area / (box.l * box.w) >= MIN_SUPPORT - EPS;
}

// Slides a point toward 0 along one axis until it meets an item face (or the wall).
const SIZE = { x: "l", y: "w", z: "h" };
const OTHER = { x: ["y", "z"], y: ["x", "z"], z: ["x", "y"] };
function slide(pt, axis, placed) {
  const [a, b] = OTHER[axis];
  let stop = 0;
  for (const p of placed) {
    const far = p[axis] + p[SIZE[axis]];
    if (far > pt[axis] + EPS) continue;
    if (pt[a] < p[a] - EPS || pt[a] > p[a] + p[SIZE[a]] - EPS) continue;
    if (pt[b] < p[b] - EPS || pt[b] > p[b] + p[SIZE[b]] - EPS) continue;
    stop = Math.max(stop, far);
  }
  return { ...pt, [axis]: stop };
}

function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i] - EPS) return true;
    if (a[i] > b[i] + EPS) return false;
  }
  return false;
}

/**
 * Places items, in the order given, into one carton.
 * Returns { placed, unplaced, volume, weight }; placed boxes carry x, y, z and their final l, w, h.
 */
export function packInto(carton, ordered, { maxWeight = MAX_WEIGHT } = {}) {
  const placed = [];
  const unplaced = [];
  let points = [{ x: 0, y: 0, z: 0 }];
  let volume = 0, weight = 0;

  for (const item of ordered) {
    if (weight + item.weight > maxWeight + EPS) { unplaced.push(item); continue; }
    let best = null;
    for (const pt of points) {
      for (const [l, w, h] of orientations(item)) {
        if (pt.x + l > carton.l + EPS || pt.y + w > carton.w + EPS || pt.z + h > carton.h + EPS) continue;
        const box = { x: pt.x, y: pt.y, z: pt.z, l, w, h };
        const key = [box.z, box.y, box.x, h];
        if (best && !lexLess(key, best.key)) continue;
        if (placed.some((p) => overlaps(box, p))) continue;
        if (!restsSafely(box, item.weight, placed)) continue;
        best = { box, key };
      }
    }
    if (!best) { unplaced.push(item); continue; }

    const box = { ...item, ...best.box };
    placed.push(box);
    volume += vol(box);
    weight += box.weight;

    const fresh = [
      { x: box.x + box.l, y: box.y, z: box.z },
      { x: box.x, y: box.y + box.w, z: box.z },
      { x: box.x, y: box.y, z: box.z + box.h },
    ];
    for (const p of fresh) points.push(p, slide(p, "y", placed), slide(p, "x", placed), slide(p, "z", placed));
    const seen = new Set();
    points = points.filter((p) => {
      const k = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return p.x < carton.l - EPS && p.y < carton.w - EPS && p.z < carton.h - EPS &&
        !placed.some((q) => p.x > q.x - EPS && p.x < q.x + q.l - EPS &&
                            p.y > q.y - EPS && p.y < q.y + q.w - EPS &&
                            p.z > q.z - EPS && p.z < q.z + q.h - EPS);
    });
    // Lowest, rear-most, left-most first, so the scan above can stop improving early.
    points.sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
  }
  return { placed, unplaced, volume, weight };
}

/** A small seeded random number generator, so searches are repeatable. */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A copy of each placed item as it stands, with its name and flags: the viewer labels and colors
// items from them when it replays the search.
const snapshot = (placed) => placed.map((p) => ({ ...p }));

/**
 * Local search over the item order for one carton: swaps and moves items in the sequence,
 * keeps changes that pack more volume, and sometimes accepts a worse order to escape dead ends
 * (simulated annealing). Stops as soon as everything fits or the budget runs out.
 */
export function searchOrder(carton, start, { iterations = 600, seed = 1, onImprove } = {}) {
  const random = rng(seed);
  const total = start.reduce((s, i) => s + vol(i), 0);
  let current = [...start];
  let currentResult = packInto(carton, current);
  let best = { order: current, result: currentResult, iteration: 0 };
  let temperature = 0.04;

  for (let it = 1; it <= iterations && best.result.unplaced.length; it++) {
    const next = [...current];
    const i = Math.floor(random() * next.length);
    let j = Math.floor(random() * next.length);
    if (i === j) j = (j + 1) % next.length;
    if (random() < 0.5) [next[i], next[j]] = [next[j], next[i]];
    else next.splice(j, 0, ...next.splice(i, 1));

    const r = packInto(carton, next);
    const delta = (r.volume - currentResult.volume) / total;
    if (delta >= 0 || random() < Math.exp(delta / temperature)) {
      current = next;
      currentResult = r;
      if (r.volume > best.result.volume + EPS) {
        best = { order: next, result: r, iteration: it };
        onImprove?.(best);
      }
    }
    temperature *= 0.995;
  }
  return best;
}

/**
 * Tries to fit every item into one carton with a strategy.
 * Returns { ok, placed, unplaced, how } and, when trace is an array, pushes search snapshots into it.
 */
export function tryCarton(carton, items, strategy = "search", { trace, iterations = 600, seed = 1 } = {}) {
  const total = items.reduce((s, i) => s + vol(i), 0);
  const note = (placed, how, iteration) => trace?.push({
    carton: carton.name, fraction: placed.reduce((s, p) => s + vol(p), 0) / total, how, iteration, placed: snapshot(placed),
  });

  if (strategy === "listed" || strategy === "largest") {
    const r = packInto(carton, strategy === "largest" ? RULES.volume.order(items) : items);
    note(r.placed, STRATEGIES[strategy].label.toLowerCase());
    return { ok: !r.unplaced.length, ...r, how: STRATEGIES[strategy].label.toLowerCase() };
  }

  let bestRule = null;
  for (const [key, rule] of Object.entries(RULES)) {
    const order = rule.order(items);
    const r = packInto(carton, order);
    if (!bestRule || r.volume > bestRule.r.volume + EPS) bestRule = { r, order, label: rule.label };
    if (!r.unplaced.length) {
      note(r.placed, rule.label);
      return { ok: true, ...r, how: rule.label };
    }
  }
  note(bestRule.r.placed, bestRule.label);
  const found = searchOrder(carton, bestRule.order, {
    iterations, seed,
    onImprove: (b) => note(b.result.placed, "search", b.iteration),
  });
  const r = found.result;
  return { ok: !r.unplaced.length, ...r, how: r.unplaced.length ? "search" : `search, order #${found.iteration}` };
}

export const fitsSomehow = (item, carton) =>
  orientations(item).some(([l, w, h]) => l <= carton.l + EPS && w <= carton.w + EPS && h <= carton.h + EPS);

/**
 * Why a carton can't possibly hold these items, without packing anything, or null if it might.
 * These checks are necessary conditions, so a carton they reject can never work.
 */
export function ruledOut(carton, items) {
  const itemVolume = items.reduce((s, i) => s + vol(i), 0);
  const weight = items.reduce((s, i) => s + i.weight, 0);
  if (weight > MAX_WEIGHT + EPS) return `Over the ${MAX_WEIGHT} lb carton limit`;
  if (vol(carton) + EPS < itemVolume) return "Too little room";
  const misfit = items.find((i) => !fitsSomehow(i, carton));
  if (misfit) {
    return fitsSomehow({ ...misfit, upright: false }, carton)
      ? `Too short for ${misfit.name} standing up`
      : `${misfit.name} doesn't fit`;
  }
  return null;
}

/** Shipping statistics for one packed carton. */
export function stats(carton, placed) {
  const itemVolume = placed.reduce((s, i) => s + vol(i), 0);
  const weight = placed.reduce((s, i) => s + i.weight, 0);
  const cartonVolume = vol(carton);
  const dimWeight = Math.ceil(cartonVolume / DIM_DIVISOR);
  const billable = Math.max(Math.ceil(weight - EPS), dimWeight, 1);
  // Center of gravity, relative to the carton's center (x, y) and floor (z).
  let cx = 0, cy = 0, cz = 0;
  for (const p of placed) {
    cx += p.weight * (p.x + p.l / 2);
    cy += p.weight * (p.y + p.w / 2);
    cz += p.weight * (p.z + p.h / 2);
  }
  const cog = weight > 0
    ? { x: cx / weight, y: cy / weight, z: cz / weight }
    : { x: carton.l / 2, y: carton.w / 2, z: 0 };
  const offCenter = Math.max(Math.abs(cog.x - carton.l / 2) / (carton.l / 2), Math.abs(cog.y - carton.w / 2) / (carton.w / 2));
  return {
    itemVolume, cartonVolume, fill: itemVolume / cartonVolume, voidVolume: cartonVolume - itemVolume,
    weight, dimWeight, billable, cog, offCenter, cogHeight: cog.z / carton.h,
  };
}

/**
 * Finds the smallest carton (by volume) that holds every item.
 *
 * Returns, for one carton:  { carton, placed, stats, tried, floor, how, trace }
 * for a split order:        { carton: null, reason: "split", shipments: [{ carton, placed, stats }], tried }
 * or an error:              { carton: null, reason: "empty" | "item-too-big", item, tried }
 *
 * floor is the smallest carton that passes the necessary checks in ruledOut. If the chosen carton
 * is the floor, no smaller carton in the list could possibly work.
 */
export function chooseCarton(lines, strategy = "search", cartons = CARTONS, { trace, iterations = 600, split = true } = {}) {
  const items = Array.isArray(lines) && lines[0]?.uid !== undefined ? lines : expand(lines);
  if (!items.length) return { carton: null, reason: "empty", tried: [] };
  const sorted = [...cartons].sort((a, b) => vol(a) - vol(b));
  const tooBig = items.find((i) => !sorted.some((c) => fitsSomehow(i, c)));
  if (tooBig) return { carton: null, reason: "item-too-big", item: tooBig, tried: [] };

  const tried = [];
  let floor = null;
  for (const carton of sorted) {
    const why = ruledOut(carton, items);
    if (why) { tried.push({ carton, why, proven: true }); continue; }
    floor ??= carton;
    const r = tryCarton(carton, items, strategy, { trace, iterations, seed: items.length * 7919 + Math.round(vol(carton)) });
    if (!r.ok) {
      tried.push({ carton, why: `${r.unplaced.length} item${r.unplaced.length > 1 ? "s" : ""} wouldn't fit`, proven: false });
      continue;
    }
    return { carton, placed: r.placed, stats: stats(carton, r.placed), tried, floor, how: r.how, trace };
  }
  if (!split) return { carton: null, reason: "no-fit", tried };
  return { ...splitOrder(items, strategy, sorted, iterations), tried };
}

/**
 * Splits an order that no single carton holds: fill the largest carton as fully as possible,
 * shrink that shipment to the smallest carton that still holds it, and repeat with what's left.
 */
export function splitOrder(items, strategy = "search", cartons = CARTONS, iterations = 300) {
  const sorted = [...cartons].sort((a, b) => vol(a) - vol(b));
  const largest = sorted[sorted.length - 1];
  let remaining = RULES.volume.order(items);
  const shipments = [];
  while (remaining.length) {
    const r = tryCarton(largest, remaining, strategy === "listed" ? "listed" : "search", { iterations, seed: remaining.length });
    if (!r.placed.length) return { carton: null, reason: "item-too-big", item: remaining[0] };
    const one = chooseCarton(r.placed.map((p) => items.find((i) => i.uid === p.uid)), "search", sorted, { iterations, split: false });
    const shipment = one.carton ? { carton: one.carton, placed: one.placed } : { carton: largest, placed: r.placed };
    shipments.push({ ...shipment, stats: stats(shipment.carton, shipment.placed) });
    const packed = new Set(r.placed.map((p) => p.uid));
    remaining = remaining.filter((i) => !packed.has(i.uid));
  }
  return { carton: null, reason: "split", shipments };
}
