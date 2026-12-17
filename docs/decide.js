// The packaging decision: which packing gives the lowest expected total cost?
//
// For each option (bare, fill only, wrap and fill, full protection) the order is packed for
// real, then priced three ways:
//   1. Shipping: postage on billable weight, plus corrugated board.
//   2. Packing: materials (fill, bubble wrap, lining) and packer time.
//   3. Expected damage: each item's probability of damage, from the risk model, times what a
//      damaged item costs (a replacement), plus the chance anything breaks times the cost of
//      sending the replacement and handling the complaint.
// The recommendation is the cheapest in total. With "must comply" on, options over the EU's
// 50% empty-space limit are ruled out unless none comply.
//
// All prices are illustrative, not any carrier's or supplier's.

import { packOption, OPTIONS, OPTION_ORDER, classOf, CLASSES } from "./protection.js?v=3.3.0";
import { itemFeatures } from "./features.js?v=3.3.0";
import { DIM_DIVISOR } from "./packer.js?v=3.3.0";

export const COSTS = {
  postageBase: 8.5,          // $ for the first billable pound (same rate as the lab)
  postagePerLb: 0.95,        // $ per additional billable pound
  boardPerSqIn: 0.0014,      // $ of corrugated board per square inch of carton surface
  pillowsPerCuIn: 0.0005,    // $ of air pillows per cubic inch filled
  paperPerCuIn: 0.0004,      // $ of crumpled kraft paper per cubic inch filled
  bubblePerSqInHalfIn: 0.0008, // $ of bubble wrap per square inch, per 1/2 inch of thickness
  liningPerSqInInch: 0.0006, // $ of lining pads per square inch of carton wall, per inch thick
  laborPerMin: 0.35,         // $ of packer time per minute (about $21 an hour)
  minutes: { bare: 0.5, fill: 0.8, wrap: 0.8, protected: 1.6 }, // base packing time per carton
  wrapMinutes: 0.35,         // extra minutes per wrapped item
  serviceCost: 8,            // $ to handle a damage claim (support time, return label)
  euLimit: 0.5,              // EU limit on empty space in e-commerce parcels, from 2030
};

const area = (b) => 2 * (b.l * b.w + b.l * b.h + b.w * b.h);
export const postage = (lb, k = COSTS) => k.postageBase + k.postagePerLb * (Math.max(1, lb) - 1);
export const billable = (c, weight) => Math.max(Math.ceil(weight - 1e-9), Math.ceil((c.l * c.w * c.h) / DIM_DIVISOR), 1);

/** What one packing costs before anything goes wrong: shipping, materials and labor. */
export function costOf(r, k = COSTS) {
  const c = r.carton, plan = r.protection;
  const weight = r.placed.reduce((s, p) => s + p.weight, 0);
  const ship = postage(billable(c, weight), k) + k.boardPerSqIn * area(c);
  const packedVolume = r.placed.reduce((s, p) => s + p.l * p.w * p.h, 0);
  const voidVolume = c.l * c.w * c.h - packedVolume;
  const fill = plan.fill === "pillows" ? k.pillowsPerCuIn * voidVolume : plan.fill === "paper" ? k.paperPerCuIn * voidVolume : 0;
  const wrapped = r.placed.filter((p) => p.wrap > 0);
  const wrap = wrapped.reduce((s, p) => s + k.bubblePerSqInHalfIn * area(p) * (p.wrap / 0.5), 0);
  const lining = k.liningPerSqInInch * area(c) * plan.lining;
  const labor = k.laborPerMin * (k.minutes[plan.option] + k.wrapMinutes * wrapped.length);
  return {
    ship, fill, wrap, lining, labor,
    materials: fill + wrap + lining,
    total: ship + fill + wrap + lining + labor,
    billable: billable(c, weight),
    reship: postage(billable(c, weight), k) + k.serviceCost,
  };
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
export function phi(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Probability that a shock with log-normal distribution (mu, sigma) beats the rating. */
export const damageProbability = (mu, sigma, rating) => 1 - phi((Math.log(rating) - mu) / sigma);

/** Expected cost of damage, from each item's damage probability (treated as independent). */
export function expectedDamage(items, reship) {
  const items$ = items.reduce((s, it) => s + it.p * it.value, 0);
  const pAny = 1 - items.reduce((s, it) => s * (1 - it.p), 1);
  return { items: items$, pAny, reship: pAny * reship, total: items$ + pAny * reship };
}

/**
 * Evaluates every option for an order and picks the cheapest in expected total cost.
 * predict(rows) -> [{ mu, sigma }] for feature rows (log peak G). Returns
 * { options: [{ option, label, r, cost, risk, items, total, compliant, empty }], best, comply, reason }.
 */
export function decide(lines, predict, { comply = false, costs = COSTS, options = OPTION_ORDER } = {}) {
  const out = [];
  for (const option of options) {
    const r = packOption(lines, option);
    if (!r.carton) continue;
    const preds = predict(itemFeatures(r, lines));
    const items = r.placed.map((p, j) => {
      const line = lines[p.line] ?? {};
      const rating = CLASSES[classOf(line)].rating;
      const { mu, sigma } = preds[j];
      return { uid: p.uid, line: p.line, name: p.name, rating, value: line.value ?? 20, mu, sigma, g: Math.exp(mu), p: damageProbability(mu, sigma, rating) };
    });
    const cost = costOf(r, costs);
    const risk = expectedDamage(items, cost.reship);
    const empty = 1 - r.stats.fill;
    out.push({ option, label: OPTIONS[option].label, r, cost, items, risk, total: cost.total + risk.total, empty, compliant: empty <= costs.euLimit + 1e-9 });
  }
  if (!out.length) return { options: out, best: null, comply };
  const pool = comply && out.some((o) => o.compliant) ? out.filter((o) => o.compliant) : out;
  const best = pool.reduce((a, b) => (b.total < a.total - 1e-9 ? b : a));
  const cheapest = out.reduce((a, b) => (b.cost.total < a.cost.total ? b : a));
  const safest = out.reduce((a, b) => (b.risk.pAny < a.risk.pAny ? b : a));
  let reason;
  if (best === cheapest && best === safest) reason = "It's both the cheapest to ship and the least likely to arrive damaged.";
  else if (best === cheapest) reason = `Extra protection would cost more than the damage it prevents: expected damage here is $${best.risk.total.toFixed(2)}.`;
  else reason = `It costs $${(best.cost.total - cheapest.cost.total).toFixed(2)} more to pack and ship than ${cheapest.label.toLowerCase()}, and saves $${(cheapest.risk.total - best.risk.total).toFixed(2)} in expected damage.`;
  if (comply && !out.some((o) => o.compliant)) reason += " No option meets the EU's 50% empty-space limit for this order.";
  return { options: out, best, comply, reason };
}
