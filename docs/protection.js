// Protective packaging, planned for each item from how fragile it is.
//
// Packers protect fragile goods in two layers, and carriers write their guidance that way:
//  1. Each fragile item gets its own wrap, so items never touch each other bare.
//     FedEx: wrap fragile products individually, then fill any empty spaces.
//  2. The whole group sits away from the carton walls, cushioned on all six sides, so a
//     drop on any face, edge or corner lands on cushioning. UPS: at least 2 in between the
//     contents and the outer box.
// Then the space that's left is filled so nothing can shift. Sturdy goods skip the wrap
// and just get blocked in with crumpled paper.
//
// Thicknesses come from the drop physics, not only from a table: an item's cushion
// (its own wrap plus the wall lining) must keep the expected peak shock of the design
// drop under its fragility rating, with a safety margin for anything breakable. The class
// minimums below are floors on top of that. Protection takes up room, so a protected
// order is packed at its wrapped sizes, inside the lining, and often needs a bigger carton:
// the trade-off between damage, carton size and the EU's empty-space limit is real.

import { chooseCarton, stats, vol, CARTONS } from "./packer.js?v=3.5.0";

const G = 9.81;
const IN = 0.0254;

/**
 * Fragility classes. rating: peak shock in G the item survives, from the bands packaging engineers
 * use (rugged goods over 115 G, moderately delicate 60 to 85 G, very delicate 25 to 40 G).
 * wrap, lining: minimum inches.
 */
export const CLASSES = {
  sturdy:   { label: "Sturdy",   rating: 150, wrap: 0,   lining: 0, examples: "books, apparel, sealed goods" },
  delicate: { label: "Delicate", rating: 70,  wrap: 0.5, lining: 1, examples: "electronics, ceramics in retail boxes" },
  fragile:  { label: "Fragile",  rating: 40,  wrap: 1,   lining: 2, examples: "glass, framed art" },
};
export const CLASS_ORDER = ["sturdy", "delicate", "fragile"];

/** The worst single drop in the test sequence, in inches. */
export const DESIGN_DROP_IN = 30;
/** Breakable items are planned to this fraction of their rating. */
export const SAFETY = 1.25;
/**
 * Cushion stiffness as a natural frequency (rad/s). Bare board and retail packaging are stiff.
 * Bubble cushioning softens with thickness, about as 1/sqrt(t): a spring of stiffness k/t.
 * Illustrative values in the range packaging handbooks give for low-density cushioning.
 */
export const BARE_OMEGA = 180;
export const CUSHION_OMEGA_1IN = 95;
/** An impact with some rebound changes an item's speed by about this multiple of the impact speed. */
export const REBOUND = 1.4;

export const cushionOmega = (t) => (t > 0 ? Math.min(BARE_OMEGA, CUSHION_OMEGA_1IN / Math.sqrt(t)) : BARE_OMEGA);
/** Expected peak shock (G) from a drop of h inches onto a cushion of natural frequency omega. */
export const expectedG = (omega, h = DESIGN_DROP_IN) => (Math.sqrt(2 * G * h * IN) * REBOUND * omega) / G;
/** The least cushion thickness (inches, to the next 1/2 in) that keeps the design drop under maxG. */
export function cushionNeeded(maxG) {
  if (expectedG(BARE_OMEGA) <= maxG) return 0;
  const omega = (maxG * G) / (Math.sqrt(2 * G * DESIGN_DROP_IN * IN) * REBOUND);
  return Math.ceil(Math.pow(CUSHION_OMEGA_1IN / omega, 2) * 2) / 2;
}

/** The class of an order line: an explicit fragility, or the older fragile flag. */
export function classOf(line) {
  if (line.fragility && CLASSES[line.fragility]) return line.fragility;
  return line.fragile ? "fragile" : "sturdy";
}

/**
 * Plans protection for a whole order: the wall lining (shared) and each line's own wrap.
 * Returns { lining, fill, plans } where plans[i] = { cls, rating, wrap, cushion, omega, expected, why }.
 */
export function planOrder(lines) {
  const classes = lines.map(classOf);
  const lining = Math.max(0, ...classes.map((c) => CLASSES[c].lining));
  const plans = lines.map((line, i) => {
    const cls = classes[i], k = CLASSES[cls];
    const target = cls === "sturdy" ? k.rating : k.rating / SAFETY;
    const need = cushionNeeded(target);
    // Wrap makes up whatever the lining doesn't; never less than the class minimum.
    const wrap = Math.max(k.wrap, Math.ceil(Math.max(0, need - lining) * 2) / 2);
    const cushion = wrap + lining;
    const omega = cushionOmega(cushion);
    const why = cls === "sturdy"
      ? "Survives the drop in its own packaging. Blocked in so it can't shift."
      : `${wrap} in wrap and ${lining} in lining keep a ${DESIGN_DROP_IN} in drop under ${Math.round(target)} G.`;
    return { cls, label: k.label, rating: k.rating, wrap, cushion, omega, expected: expectedG(omega), why };
  });
  const fill = classes.some((c) => c !== "sturdy") ? "pillows" : "paper";
  return { lining, fill, plans };
}

/** Bubble wrap weighs about 0.01 lb per square foot per 1/2 inch of thickness. */
const wrapWeight = (l, w, h, t) => (t > 0 ? (0.01 * 2 * ((l + 2 * t) * (w + 2 * t) + (l + 2 * t) * (h + 2 * t) + (w + 2 * t) * (h + 2 * t)) / 144) * (t / 0.5) : 0);

/** Order lines at their wrapped sizes, each carrying its product size (core) and plan. */
export function wrapLines(lines, plan = planOrder(lines)) {
  return lines.map((line, i) => {
    const p = plan.plans[i], t = p.wrap;
    return {
      ...line,
      l: line.l + 2 * t, w: line.w + 2 * t, h: line.h + 2 * t,
      weight: line.weight + wrapWeight(line.l, line.w, line.h, t),
      // Nothing heavy goes on a fragile item, wrapped or not.
      fragile: p.cls === "fragile",
      cls: p.cls, wrap: t, omega: p.omega, rating: p.rating,
      core: { l: line.l, w: line.w, h: line.h, weight: line.weight },
    };
  });
}

/** A packed box's product size, matched to how the wrapped box was turned. */
function coreOf(p) {
  if (!p.core) return null;
  const t = p.wrap;
  return { l: p.l - 2 * t, w: p.w - 2 * t, h: p.h - 2 * t };
}

/** Moves a packing from inside the lining to the carton's own coordinates, and counts only products as filled. */
function lift(carton, placed, d) {
  const out = placed.map((p) => ({ ...p, x: p.x + d, y: p.y + d, z: p.z + d }));
  const s = stats(carton, out);
  const productVolume = out.reduce((a, p) => a + vol(coreOf(p) ?? p), 0);
  // Under the EU rule, wrap, lining and fill all count as empty space: only the products fill the box.
  return {
    placed: out,
    stats: { ...s, packedVolume: s.itemVolume, itemVolume: productVolume, fill: productVolume / s.cartonVolume, voidVolume: s.cartonVolume - productVolume },
  };
}

/**
 * chooseCarton for a protected order: items packed at their wrapped sizes inside a lining of
 * plan.lining inches on all six sides. Returns chooseCarton's shape, in outer-carton coordinates,
 * plus { protection: { lining, fill, plans } }.
 */
export function chooseProtected(lines, strategy = "search", cartons = CARTONS, opts = {}) {
  return packOption(lines, "protected", strategy, cartons, opts);
}

/** Drop-test input for a protected packing: the space inside the lining, and items in its coordinates. */
export function insideLining(carton, placed, d) {
  return {
    carton: { l: carton.l - 2 * d, w: carton.w - 2 * d, h: carton.h - 2 * d, name: carton.name },
    placed: placed.map((p) => ({ ...p, x: p.x - d, y: p.y - d, z: p.z - d })),
  };
}

/* ---------- Packaging options ---------- */

/**
 * The packaging choices a packing station actually has, cheapest first.
 *  bare:      products loose in the carton.
 *  fill:      void fill (air pillows or paper) around the products, no wrap.
 *  wrap:      each breakable item wrapped to its class minimum, then void fill.
 *  protected: the full plan above: wrap sized by physics, a lining on all six sides, then fill.
 */
export const OPTIONS = {
  bare: { label: "Bare", short: "Bare", about: "Products loose in the carton." },
  fill: { label: "Fill only", short: "Fill", about: "Void fill around the products, no wrap." },
  wrap: { label: "Wrap and fill", short: "Wrap", about: "Breakables wrapped individually, then void fill." },
  protected: { label: "Full protection", short: "Full", about: "Wrap sized by physics, a lining on all six sides, then fill." },
};
export const OPTION_ORDER = ["bare", "fill", "wrap", "protected"];

/** How much of a pillow- or paper-filled gap works as cushioning, compared with a fitted lining. */
export const FILL_EFFICIENCY = { pillows: 0.6, paper: 0.4, none: 0 };
/** Gaps beyond this many inches add no more cushioning. */
export const MAX_GAP = 4;

/** The plan for one option: { option, lining, fill, plans } in planOrder's shape. */
export function planOption(lines, option = "protected") {
  if (option === "protected") return { option, ...planOrder(lines) };
  const full = planOrder(lines);
  const fill = option === "bare" ? "none" : full.fill;
  const plans = lines.map((line, i) => {
    const cls = classOf(line), k = CLASSES[cls];
    const wrap = option === "wrap" ? k.wrap : 0;
    return { ...full.plans[i], wrap, cushion: wrap, omega: cushionOmega(wrap), expected: expectedG(cushionOmega(wrap)),
      why: wrap ? `${wrap} in wrap, the minimum for ${k.label.toLowerCase()} items.` : "No wrap." };
  });
  return { option, lining: 0, fill, plans };
}

/**
 * Each packed item's cushion against the carton walls, from the packing's actual geometry:
 * its own wrap, plus the lining, plus part of any filled gap beyond the lining.
 * Returns the placed items with cushion (in), omega and the wall gap they were given.
 */
export function cushionItems(carton, placed, plan) {
  const eff = FILL_EFFICIENCY[plan.fill] ?? 0;
  return placed.map((p) => {
    const gap = Math.min(p.x, p.y, p.z, carton.l - p.x - p.l, carton.w - p.y - p.w, carton.h - p.z - p.h);
    const g = Math.max(0, Math.min(MAX_GAP, gap));
    const t = (p.wrap || 0) + (plan.fill === "none" ? 0 : Math.min(g, plan.lining) + eff * Math.max(0, g - plan.lining));
    return { ...p, wallGap: gap, cushion: t, omega: cushionOmega(t) };
  });
}

/**
 * Packs an order for one option. Returns chooseCarton's shape in outer-carton coordinates, with
 * { protection: plan, fillFloor: inches of fill under the goods }, and each placed item carrying its cushion and omega for the drop test.
 */
export function packOption(lines, option = "protected", strategy = "search", cartons = CARTONS, opts = {}) {
  const plan = planOption(lines, option);
  const d = plan.lining;
  const inner = cartons
    .filter((c) => Math.min(c.l, c.w, c.h) > 2 * d + 0.5)
    .map((c) => ({ ...c, l: c.l - 2 * d, w: c.w - 2 * d, h: c.h - 2 * d, outer: c }));
  const r = chooseCarton(wrapLines(lines, plan), strategy, inner, opts);
  const outer = (c) => c?.outer ?? c;
  const res = { ...r, tried: (r.tried || []).map((t) => ({ ...t, carton: outer(t.carton) })), floor: outer(r.floor), protection: plan };
  if (opts.trace) opts.trace.forEach((e) => (e.placed = e.placed.map((p) => ({ ...p, x: p.x + d, y: p.y + d, z: p.z + d }))));
  const finish = (c, placed) => {
    const l = lift(c, placed, d);
    const { placed: centered, floor } = settle(c, l.placed, plan);
    return { carton: c, stats: l.stats, fillFloor: floor, placed: cushionItems(c, centered, plan) };
  };
  if (r.carton) return { ...res, ...finish(outer(r.carton), r.placed) };
  if (r.shipments) return { ...res, shipments: r.shipments.map((s) => finish(outer(s.carton), s.placed)) };
  return res;
}

/**
 * Where a packer puts the goods when there's fill: centered across the carton, and, without a
 * lining, on a bed of fill up to 2 in deep (half the spare height). Returns { placed, floor }.
 */
export function settle(carton, placed, plan) {
  if (plan.fill === "none" || !placed.length) return { placed, floor: 0 };
  const d = plan.lining;
  const box = (k, s) => [Math.min(...placed.map((p) => p[k])), Math.max(...placed.map((p) => p[k] + p[s]))];
  const [x0, x1] = box("x", "l"), [y0, y1] = box("y", "w"), [z0, z1] = box("z", "h");
  const dx = (carton.l - (x1 - x0)) / 2 - x0, dy = (carton.w - (y1 - y0)) / 2 - y0;
  const floor = d > 0 ? 0 : Math.min(2, Math.floor(((carton.h - (z1 - z0)) / 2) * 4) / 4);
  return { placed: placed.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy, z: p.z + floor })), floor };
}

/** Drop-test arguments for a packing from packOption: carton, placed items and options. */
export function dropInput(r) {
  const plan = r.protection;
  if (plan.option === "bare") return { carton: r.carton, placed: r.placed, opts: {} };
  if (plan.lining > 0) return { ...insideLining(r.carton, r.placed, plan.lining), opts: { protectedPack: true } };
  // Without a lining, the bed of fill under the goods is simulated as a raised, cushioned floor.
  return { carton: r.carton, placed: r.placed, opts: { protectedPack: true, floor: r.fillFloor || 0 } };
}
