// Features for the damage-risk model: one row per packed item.
//
// The same function runs in the dataset generator (Node) and in the browser, so the model
// sees exactly the inputs it was trained on. Each row describes the item, its protection,
// where it sits in the carton and what's around it. One feature is physics-informed: the
// textbook cushioned-impact estimate of its shock, which ignores mass and bearing area. The network learns what that formula
// misses: rebounds, stacking, mass, position and the spread of real handling.

import { CLASSES, classOf, expectedG } from "./protection.js?v=3.6.0";

export const FEATURES = [
  "log_rating", "cls_delicate", "cls_fragile", "log_weight", "dim_small", "dim_mid", "dim_large", "log_aspect", "upright",
  "log_load_small_face", "log_load_large_face",
  "wrap", "lining", "cushion", "wall_gap", "log_expected_g", "fill_pillows", "fill_paper", "blocked", "fill_floor",
  "carton_small", "carton_mid", "carton_large", "log_carton_volume", "empty_share", "packed_share",
  "z_frac", "top_frac", "log_load_above", "items_below", "touching", "log_order_weight", "weight_share", "log_items",
];

const EPS = 0.05;
const sorted3 = (a, b, c) => [a, b, c].sort((x, y) => x - y);
const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

/**
 * Feature rows for every item of one packing.
 * r: a packing from packOption ({ carton, placed, stats, fillFloor, protection }); lines: the order lines.
 * Returns an array of Float64Array rows, in r.placed order.
 */
export function itemFeatures(r, lines) {
  const c = r.carton, plan = r.protection, placed = r.placed;
  const total = placed.reduce((s, p) => s + p.weight, 0);
  const cartonVol = c.l * c.w * c.h;
  const [cs, cm, cl] = sorted3(c.l, c.w, c.h);
  return placed.map((p) => {
    const line = lines[p.line] ?? {};
    const cls = classOf(line);
    const rating = CLASSES[cls].rating;
    const core = p.core ?? { l: p.l, w: p.w, h: p.h, weight: p.weight };
    const [ds, dm, dl] = sorted3(core.l, core.w, core.h);
    let loadAbove = 0, below = 0, touching = 0;
    for (const q of placed) {
      if (q === p) continue;
      const ox = overlap(p.x, p.x + p.l, q.x, q.x + q.l), oy = overlap(p.y, p.y + p.w, q.y, q.y + q.w), oz = overlap(p.z, p.z + p.h, q.z, q.z + q.h);
      if (ox > EPS && oy > EPS && q.z >= p.z + p.h - EPS) loadAbove += q.weight;
      if (ox > EPS && oy > EPS && q.z + q.h <= p.z + EPS) below++;
      // Touching: faces within EPS and overlapping on the other two axes.
      if ((Math.abs(ox) <= EPS && oy > EPS && oz > EPS) || (Math.abs(oy) <= EPS && ox > EPS && oz > EPS) || (Math.abs(oz) <= EPS && ox > EPS && oy > EPS)) touching++;
    }
    const f = {
      log_rating: Math.log(rating),
      cls_delicate: cls === "delicate" ? 1 : 0,
      cls_fragile: cls === "fragile" ? 1 : 0,
      log_weight: Math.log1p(core.weight ?? p.weight),
      dim_small: ds / 10, dim_mid: dm / 10, dim_large: dl / 10,
      log_aspect: Math.log(dl / Math.max(0.1, ds)),
      upright: line.upright ? 1 : 0,
      // Static load in pounds per square inch on the smallest and largest faces, as packed:
      // the quantity cushion curves are drawn against.
      log_load_small_face: Math.log(p.weight / Math.min(p.l * p.w, p.l * p.h, p.w * p.h)),
      log_load_large_face: Math.log(p.weight / Math.max(p.l * p.w, p.l * p.h, p.w * p.h)),
      wrap: p.wrap || 0,
      lining: plan.lining,
      cushion: p.cushion ?? 0,
      wall_gap: Math.min(6, Math.max(0, p.wallGap ?? 0)) / 4,
      log_expected_g: Math.log(expectedG(p.omega ?? 180)),
      fill_pillows: plan.fill === "pillows" ? 1 : 0,
      fill_paper: plan.fill === "paper" ? 1 : 0,
      blocked: plan.option === "bare" ? 0 : 1,
      fill_floor: r.fillFloor || 0,
      carton_small: cs / 10, carton_mid: cm / 10, carton_large: cl / 10,
      log_carton_volume: Math.log(cartonVol),
      empty_share: 1 - r.stats.fill,
      packed_share: (r.stats.packedVolume ?? r.stats.itemVolume) / cartonVol,
      z_frac: p.z / c.h,
      top_frac: (p.z + p.h) / c.h,
      log_load_above: Math.log1p(loadAbove),
      items_below: below,
      touching,
      log_order_weight: Math.log1p(total),
      weight_share: total > 0 ? p.weight / total : 1,
      log_items: Math.log(placed.length),
    };
    return Float64Array.from(FEATURES, (k) => f[k]);
  });
}
