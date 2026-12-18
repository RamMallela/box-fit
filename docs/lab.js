// Carton assortment lab: which k carton sizes should a warehouse stock?
//
// 1. Generate a realistic order history from a product catalog (seeded, so it's repeatable).
// 2. For every order and every candidate carton, work out whether the order fits and what
//    shipping it in that carton would cost (postage on billable weight, cardboard, void fill).
// 3. Choose k cartons that minimize the total cost when each order goes in the cheapest
//    stocked carton it fits. This is the p-median problem (the same structure as facility
//    location), solved with greedy construction plus swap improvement (Teitz and Bart, 1968).
//
// All products, orders and prices here are made up for illustration.

import { tryCarton, ruledOut, expand, stats, rng, vol, DIM_DIVISOR } from "./packer.js?v=3.5.0";
import { readTable, toCSV, yes } from "./csv.js?v=3.5.0";

/** Products: typical retail package sizes in inches, weights in pounds, retail values in dollars, and fragility. */
export const CATALOG = [
  // Books and media
  { sku: "BK-PB", name: "Paperback", cat: "Books", l: 8, w: 5.25, h: 0.9, weight: 0.6, value: 12 },
  { sku: "BK-HC", name: "Hardcover", cat: "Books", l: 9.5, w: 6.5, h: 1.25, weight: 1.6, value: 28 },
  { sku: "BK-CK", name: "Cookbook", cat: "Books", l: 10, w: 8, h: 1, weight: 2.2, value: 35 },
  { sku: "BK-KD", name: "Board book", cat: "Books", l: 6, w: 6, h: 0.75, weight: 0.5, value: 9 },
  // Apparel, folded and bagged
  { sku: "AP-TS", name: "T-shirt", cat: "Apparel", l: 10, w: 8, h: 1, weight: 0.4, value: 18 },
  { sku: "AP-HD", name: "Hoodie", cat: "Apparel", l: 12, w: 10, h: 2.5, weight: 1.3, value: 45 },
  { sku: "AP-JN", name: "Jeans", cat: "Apparel", l: 12, w: 9, h: 2, weight: 1.5, value: 55 },
  { sku: "AP-SK", name: "Socks, 3-pack", cat: "Apparel", l: 8, w: 5, h: 1.5, weight: 0.4, value: 14 },
  { sku: "AP-CP", name: "Cap (boxed)", cat: "Apparel", l: 8, w: 7, h: 5, weight: 0.3, value: 24 },
  { sku: "AP-SH", name: "Shoebox", cat: "Apparel", l: 13, w: 8.5, h: 5, weight: 2.4, value: 90 },
  { sku: "AP-KS", name: "Kids shoebox", cat: "Apparel", l: 10, w: 6.5, h: 4, weight: 1.1, value: 45 },
  // Kitchen
  { sku: "KT-MG", name: "Mug (boxed)", cat: "Kitchen", l: 4.5, w: 4.5, h: 4.75, weight: 1.1, upright: true, value: 16, fragility: "delicate" },
  { sku: "KT-FP", name: "French press (boxed)", cat: "Kitchen", l: 6.5, w: 4.5, h: 9, weight: 1.8, upright: true, fragile: true, value: 35, fragility: "fragile" },
  { sku: "KT-CB", name: "Coffee beans, 12 oz", cat: "Kitchen", l: 7, w: 4, h: 2.5, weight: 0.8, value: 16 },
  { sku: "KT-TT", name: "Tea tin", cat: "Kitchen", l: 3.5, w: 3.5, h: 4.5, weight: 0.4, upright: true, value: 12 },
  { sku: "KT-SP", name: "Spice set", cat: "Kitchen", l: 8, w: 5, h: 3, weight: 1.2, value: 30, fragility: "delicate" },
  { sku: "KT-KN", name: "Chef's knife (boxed)", cat: "Kitchen", l: 14, w: 3, h: 1.5, weight: 0.6, value: 60 },
  { sku: "KT-GS", name: "Glass storage set", cat: "Kitchen", l: 10, w: 7, h: 6, weight: 3.5, fragile: true, value: 40, fragility: "fragile" },
  // Electronics
  { sku: "EL-PC", name: "Phone case", cat: "Electronics", l: 7, w: 4, h: 1, weight: 0.2, value: 20 },
  { sku: "EL-EB", name: "Earbuds (boxed)", cat: "Electronics", l: 4, w: 4, h: 2, weight: 0.3, value: 80, fragility: "delicate" },
  { sku: "EL-CH", name: "Wall charger", cat: "Electronics", l: 4, w: 3, h: 2, weight: 0.3, value: 25 },
  { sku: "EL-CB", name: "USB-C cable", cat: "Electronics", l: 6, w: 4, h: 1, weight: 0.2, value: 15 },
  { sku: "EL-MS", name: "Mouse (boxed)", cat: "Electronics", l: 5, w: 3.5, h: 2.5, weight: 0.4, value: 30, fragility: "delicate" },
  { sku: "EL-KB", name: "Keyboard (boxed)", cat: "Electronics", l: 17.5, w: 6, h: 1.75, weight: 1.9, value: 70, fragility: "delicate" },
  { sku: "EL-WC", name: "Webcam (boxed)", cat: "Electronics", l: 6, w: 4, h: 4, weight: 0.6, value: 60, fragility: "delicate" },
  { sku: "EL-SP", name: "Bluetooth speaker", cat: "Electronics", l: 8, w: 4, h: 4, weight: 1.4, value: 50, fragility: "delicate" },
  { sku: "EL-TB", name: "Tablet (boxed)", cat: "Electronics", l: 11, w: 8, h: 2, weight: 1.9, fragile: true, value: 330, fragility: "fragile" },
  // Beauty
  { sku: "BT-LT", name: "Lotion", cat: "Beauty", l: 2.5, w: 2, h: 7, weight: 0.6, upright: true, value: 12, fragility: "delicate" },
  { sku: "BT-PF", name: "Perfume (boxed)", cat: "Beauty", l: 4, w: 3, h: 6, weight: 0.7, upright: true, fragile: true, value: 85, fragility: "fragile" },
  { sku: "BT-MK", name: "Makeup kit", cat: "Beauty", l: 8, w: 6, h: 2, weight: 0.8, value: 40 },
  { sku: "BT-SH", name: "Shampoo", cat: "Beauty", l: 3, w: 2.5, h: 8.5, weight: 1.0, upright: true, value: 10 },
  // Home
  { sku: "HM-CN", name: "Candle (boxed)", cat: "Home", l: 4, w: 4, h: 5, weight: 1.2, upright: true, value: 22, fragility: "delicate" },
  { sku: "HM-FR", name: "Picture frame", cat: "Home", l: 10, w: 8, h: 1.5, weight: 1.4, fragile: true, value: 30, fragility: "fragile" },
  { sku: "HM-TW", name: "Towel set", cat: "Home", l: 12, w: 10, h: 4, weight: 2.6, value: 40 },
  { sku: "HM-LP", name: "Desk lamp (boxed)", cat: "Home", l: 10, w: 5, h: 4, weight: 1.6, upright: true, value: 45, fragility: "delicate" },
  { sku: "HM-PL", name: "Throw pillow (vacuum packed)", cat: "Home", l: 14, w: 10, h: 3, weight: 1.0, value: 25 },
  // Toys and games
  { sku: "TY-PZ", name: "Jigsaw puzzle", cat: "Toys", l: 10, w: 8, h: 2, weight: 1.1, value: 20 },
  { sku: "TY-BG", name: "Board game", cat: "Toys", l: 11.5, w: 11.5, h: 3, weight: 2.8, value: 40 },
  { sku: "TY-PL", name: "Plush toy", cat: "Toys", l: 9, w: 7, h: 6, weight: 0.5, value: 20 },
  { sku: "TY-BS", name: "Building set", cat: "Toys", l: 15, w: 10, h: 3, weight: 2.0, value: 60 },
  // Sports
  { sku: "SP-YB", name: "Yoga block", cat: "Sports", l: 9, w: 6, h: 4, weight: 0.8, value: 15 },
  { sku: "SP-WB", name: "Water bottle (boxed)", cat: "Sports", l: 3.25, w: 3.25, h: 10, weight: 0.7, upright: true, value: 25 },
  { sku: "SP-RB", name: "Resistance bands", cat: "Sports", l: 8, w: 6, h: 3, weight: 1.2, value: 20 },
];

/** Stock carton sizes a warehouse could choose from (inside dimensions, inches). */
export const CANDIDATES = [
  [6, 4, 4], [6, 6, 4], [6, 6, 6], [8, 6, 4], [8, 6, 6], [8, 8, 4], [8, 8, 6], [8, 8, 8],
  [9, 6, 3], [10, 8, 4], [10, 8, 6], [10, 10, 6], [10, 10, 10], [12, 9, 4], [12, 9, 6],
  [12, 10, 8], [12, 12, 6], [12, 12, 8], [12, 12, 12], [14, 10, 6], [14, 12, 8], [14, 14, 10],
  [16, 12, 8], [16, 12, 12], [16, 16, 12], [18, 12, 12], [18, 14, 10], [20, 16, 12],
  [24, 18, 12], [24, 18, 18],
].map(([l, w, h]) => ({ name: `${l} × ${w} × ${h}`, l, w, h }));

/** Illustrative prices. Postage is a made-up ground rate, not any carrier's real rate card. */
export const PRICES = {
  postageBase: 8.5,        // $ for the first billable pound
  postagePerLb: 0.95,      // $ per additional billable pound
  boardPerSqIn: 0.0014,    // $ of corrugated board per square inch of carton surface
  fillPerCuIn: 0.0005,     // $ of air pillows per cubic inch of empty space
};

export const postage = (lb, p = PRICES) => p.postageBase + p.postagePerLb * (Math.max(1, lb) - 1);
export const boardCost = (c, p = PRICES) => p.boardPerSqIn * 2 * (c.l * c.w + c.l * c.h + c.w * c.h);

/** Cost of shipping an order (total volume and weight) in carton c. */
export function shipCost(c, itemVolume, weight, prices = PRICES) {
  const billable = Math.max(Math.ceil(weight - 1e-9), Math.ceil(vol(c) / DIM_DIVISOR), 1);
  const postageCost = postage(billable, prices);
  const board = boardCost(c, prices);
  const fill = prices.fillPerCuIn * (vol(c) - itemVolume);
  return { total: postageCost + board + fill, postage: postageCost, board, fill, billable };
}

/**
 * Generates n orders. Order sizes follow what e-commerce order data usually shows: most orders
 * have one or two lines, a few have many. Products follow a long-tail (Zipf) popularity, and
 * a second line is often from the same category as the first.
 */
export function generateOrders(n, seed = 2026) {
  const random = rng(seed);
  // Popularity rank: shuffle the catalog with the seed, then weight rank r by 1 / r^0.9.
  const ranked = CATALOG.map((p) => ({ p, k: random() })).sort((a, b) => a.k - b.k).map((x) => x.p);
  const weights = ranked.map((_, r) => 1 / Math.pow(r + 1, 0.9));
  const pick = (pool, w) => {
    let t = random() * w.reduce((s, x) => s + x, 0);
    for (let i = 0; i < pool.length; i++) if ((t -= w[i]) <= 0) return pool[i];
    return pool[pool.length - 1];
  };
  const orders = [];
  while (orders.length < n) {
    let lines = 1;
    while (lines < 8 && random() < 0.42) lines++;
    const chosen = new Map();
    const first = pick(ranked, weights);
    chosen.set(first.sku, 1);
    for (let i = 1; i < lines; i++) {
      const sameCat = random() < 0.55;
      const pool = sameCat ? ranked.filter((p) => p.cat === first.cat) : ranked;
      const w = sameCat ? pool.map((p) => weights[ranked.indexOf(p)]) : weights;
      const p = pick(pool, w);
      chosen.set(p.sku, (chosen.get(p.sku) || 0) + 1);
    }
    const orderLines = [...chosen].map(([sku, count]) => {
      const p = CATALOG.find((x) => x.sku === sku);
      const qty = count + (random() < 0.1 ? 1 : 0);
      return { ...p, qty };
    });
    const units = orderLines.reduce((s, l) => s + l.qty, 0);
    const weight = orderLines.reduce((s, l) => s + l.qty * l.weight, 0);
    if (units > 12 || weight > 45) continue; // would ship as freight or split; out of scope here
    orders.push({ id: orders.length + 1, lines: orderLines });
  }
  return orders;
}

/**
 * For every order and candidate: does it fit, and what would it cost?
 * Returns a Float64Array of n × m costs (Infinity where it doesn't fit) plus per-order totals.
 * Uses the five sorting rules (no local search) to keep this fast; a carton that dominates
 * one that fits (at least as long, wide and tall) is known to fit without packing.
 */
export function costMatrix(orders, candidates = CANDIDATES, { onProgress, iterations = 0, prices = PRICES, comply = false } = {}) {
  const n = orders.length, m = candidates.length;
  const fit = new Uint8Array(n * m);
  const info = orders.map(() => null);
  const byVol = candidates.map((c, j) => j).sort((a, b) => vol(candidates[a]) - vol(candidates[b]));
  let packs = 0;
  for (let i = 0; i < n; i++) {
    const items = expand(orders[i].lines);
    const itemVolume = items.reduce((s, x) => s + vol(x), 0);
    const weight = items.reduce((s, x) => s + x.weight, 0);
    info[i] = { itemVolume, weight, units: items.length };
    const fits = [];
    for (const j of byVol) {
      const c = candidates[j];
      let ok = fits.some((f) => c.l >= f.l && c.w >= f.w && c.h >= f.h);
      if (!ok && !ruledOut(c, items)) {
        packs++;
        ok = tryCarton(c, items, "search", { iterations, seed: i + 1 }).ok;
      }
      if (ok) {
        fits.push(c);
        fit[i * m + j] = 1;
      }
    }
    if (onProgress && (i % 100 === 99 || i === n - 1)) onProgress((i + 1) / n);
  }
  return reprice({ fit, info, n, m, packs, candidates }, prices, { comply });
}

/** The EU's limit on empty space in e-commerce parcels from 2030 (packaging regulation, PPWR). */
export const EU_EMPTY_LIMIT = 0.5;
/**
 * In "must comply" mode, a carton over the limit carries this penalty for an order that some
 * candidate could ship compliantly, so the optimizer only accepts non-compliance where it can't
 * be avoided. Reported costs never include it.
 */
export const COMPLY_PENALTY = 1000;
export const compliant = (c, itemVolume) => 1 - itemVolume / vol(c) <= EU_EMPTY_LIMIT + 1e-9;

/** Recomputes every order-carton cost for new prices. Fit doesn't depend on prices, so nothing is repacked. */
export function reprice(M, prices = PRICES, { comply = false } = {}) {
  const { fit, info, n, m, candidates } = M;
  const cost = new Float64Array(n * m).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const canComply = comply && candidates.some((c, j) => fit[i * m + j] && compliant(c, info[i].itemVolume));
    for (let j = 0; j < m; j++) {
      if (!fit[i * m + j]) continue;
      const c = candidates[j];
      cost[i * m + j] = shipCost(c, info[i].itemVolume, info[i].weight, prices).total + (canComply && !compliant(c, info[i].itemVolume) ? COMPLY_PENALTY : 0);
    }
  }
  return { ...M, cost, prices, comply };
}

/** Total cost of serving every order from the set S (indices into candidates); also returns each order's carton. */
export function evaluate({ cost, n, m }, S) {
  let total = 0;
  const assign = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    let best = Infinity, bj = -1;
    for (const j of S) {
      const c = cost[i * m + j];
      if (c < best) { best = c; bj = j; }
    }
    total += best;
    assign[i] = bj;
  }
  return { total, assign };
}

/**
 * Chooses k cartons minimizing total cost. Greedy: add the carton that lowers cost most,
 * k times. Then swap: replace any stocked carton with any unstocked one while that helps.
 */
export function chooseAssortment(matrix, k) {
  const { cost, n, m } = matrix;
  // best[i]: order i's cheapest cost among the current set
  let S = [];
  let best = new Float64Array(n).fill(Infinity);
  const totalOf = (arr) => { let t = 0; for (let i = 0; i < n; i++) t += arr[i]; return t; };
  for (let step = 0; step < k; step++) {
    let pick = -1, pickTotal = Infinity;
    for (let j = 0; j < m; j++) {
      if (S.includes(j)) continue;
      let t = 0;
      for (let i = 0; i < n; i++) t += Math.min(best[i], cost[i * m + j]);
      // Infinity totals compare equal, so break ties toward the carton that fits the most orders.
      if (t < pickTotal || (pick === -1)) { pick = j; pickTotal = t; }
      else if (t === pickTotal && !isFinite(t) && coverage(matrix, j) > coverage(matrix, pick)) pick = j;
    }
    S.push(pick);
    for (let i = 0; i < n; i++) best[i] = Math.min(best[i], cost[i * m + pick]);
  }
  let total = evaluate(matrix, S).total;
  let swaps = 0;
  for (let improved = true; improved;) {
    improved = false;
    for (let a = 0; a < S.length && !improved; a++) {
      for (let j = 0; j < m && !improved; j++) {
        if (S.includes(j)) continue;
        const trial = S.map((x, idx) => (idx === a ? j : x));
        const t = evaluate(matrix, trial).total;
        if (t < total - 1e-6) { S = trial; total = t; improved = true; swaps++; }
      }
    }
  }
  const cands = matrix.candidates ?? CANDIDATES;
  return { set: [...S].sort((a, b) => vol(cands[a]) - vol(cands[b])), total, swaps };
}

function coverage({ cost, n, m }, j) {
  let c = 0;
  for (let i = 0; i < n; i++) if (isFinite(cost[i * m + j])) c++;
  return c;
}

/** Cost if every candidate were stocked: no k-carton assortment can beat this. */
export function lowerBound(matrix) {
  return evaluate(matrix, [...Array(matrix.m).keys()]).total;
}

/** Summaries for the dashboard: per-carton usage, fill rates, cost breakdown. */
export function summarize(matrix, orders, S, candidates = matrix.candidates ?? CANDIDATES) {
  const { assign } = evaluate(matrix, S);
  const perCarton = S.map((j) => ({ j, carton: candidates[j], orders: 0, fillSum: 0, examples: [] }));
  const index = new Map(S.map((j, k) => [j, k]));
  const breakdown = { postage: 0, board: 0, fill: 0 };
  const fills = [];
  let billable = 0, actual = 0, real = 0, compliantOrders = 0;
  for (let i = 0; i < matrix.n; i++) {
    const j = assign[i];
    if (j < 0) continue;
    const c = candidates[j];
    const { itemVolume, weight } = matrix.info[i];
    const cst = shipCost(c, itemVolume, weight, matrix.prices ?? PRICES);
    breakdown.postage += cst.postage; breakdown.board += cst.board; breakdown.fill += cst.fill;
    real += cst.total;
    if (compliant(c, itemVolume)) compliantOrders++;
    billable += cst.billable; actual += weight;
    const fill = itemVolume / vol(c);
    fills.push(fill);
    const pc = perCarton[index.get(j)];
    pc.orders++;
    pc.fillSum += fill;
    if (pc.examples.length < 6) pc.examples.push(orders[i].id);
  }
  // Report what shipping actually costs: the compliance penalty only steers the choice.
  return {
    total: real, perOrder: real / matrix.n, breakdown, fills, billable, actual, compliance: compliantOrders / matrix.n,
    cartons: perCarton.map((p) => ({ ...p, share: p.orders / matrix.n, avgFill: p.orders ? p.fillSum / p.orders : 0 })),
  };
}

/** Packs one order in one carton for display, with the full search. */
export function packForDisplay(order, carton) {
  const items = expand(order.lines);
  const r = tryCarton(carton, items, "search", { iterations: 600, seed: order.id });
  return { carton, placed: r.placed, stats: stats(carton, r.placed), ok: r.ok };
}

/** A typical generic assortment of 14 sizes, used as the baseline. */
export const STANDARD_14 = ["6 × 6 × 6", "8 × 6 × 4", "9 × 6 × 3", "10 × 8 × 4", "10 × 8 × 6", "12 × 9 × 4", "12 × 10 × 8",
  "12 × 12 × 12", "14 × 10 × 6", "16 × 12 × 8", "18 × 14 × 10", "20 × 16 × 12", "24 × 18 × 12", "24 × 18 × 18"]
  .map((name) => CANDIDATES.findIndex((c) => c.name === name));

/** Everything the dashboard shows, for k = 1 .. maxK. */
export function analyze(M, orders, maxK = 12) {
  const bound = summarize(M, orders, [...Array(M.m).keys()]).total;
  const standard = summarize(M, orders, STANDARD_14);
  const byK = [];
  for (let k = 1; k <= maxK; k++) {
    const a = chooseAssortment(M, k);
    byK.push({ k, set: a.set, swaps: a.swaps, ...summarize(M, orders, a.set) });
  }
  // The most any assortment could achieve: orders that fit at least one candidate compliantly.
  let achievable = 0;
  for (let i = 0; i < M.n; i++) if (M.candidates.some((c, j) => M.fit[i * M.m + j] && compliant(c, M.info[i].itemVolume))) achievable++;
  return { n: M.n, bound, standard: { set: STANDARD_14, ...standard }, byK, achievable: achievable / M.n, comply: !!M.comply };
}


/* ---------- Your own order history ---------- */

export const ORDER_COLUMNS = ["order_id", "item", "length_in", "width_in", "height_in", "weight_lb", "quantity", "upright", "fragile"];

/** An order history as CSV: the template download, and a way to export generated orders. */
export function ordersCSV(orders) {
  const rows = [ORDER_COLUMNS];
  for (const o of orders) for (const l of o.lines) rows.push([o.id, l.name, l.l, l.w, l.h, l.weight, l.qty ?? 1, l.upright ? "yes" : "", l.fragile ? "yes" : ""]);
  return toCSV(rows);
}

const largest = CANDIDATES.reduce((a, c) => (vol(c) > vol(a) ? c : a));
const fitsLargest = (l) => {
  const d = [l.l, l.w, l.h].sort((a, b) => a - b), c = [largest.l, largest.w, largest.h].sort((a, b) => a - b);
  return d.every((v, i) => v <= c[i] + 1e-9);
};

/**
 * Reads an order history CSV: one row per order line. Returns { orders, errors, skipped }.
 * Required columns: order_id, length_in, width_in, height_in, weight_lb. Optional: item, quantity
 * (default 1), upright and fragile (yes/no). Lines with bad values are reported and left out; orders
 * with an item bigger than the largest candidate carton, or over 50 lb, are left out and counted.
 */
export function readOrders(text, { maxOrders = 50000 } = {}) {
  const { header, records } = readTable(text);
  const errors = [];
  for (const col of ["order_id", "length_in", "width_in", "height_in", "weight_lb"]) if (!header.includes(col)) errors.push(`The header needs an "${col}" column. Expected columns: ${ORDER_COLUMNS.join(", ")}.`);
  if (errors.length) return { orders: [], errors, skipped: 0 };
  const byId = new Map();
  for (const r of records) {
    const [l, w, h, weight] = ["length_in", "width_in", "height_in", "weight_lb"].map((k) => Number(r[k]));
    const qty = r.quantity === undefined || r.quantity === "" ? 1 : Number(r.quantity);
    const bad = [];
    if (!r.order_id) bad.push("order_id is empty");
    if (![l, w, h].every((v) => v > 0 && v <= 120)) bad.push("length_in, width_in and height_in should be between 0 and 120");
    if (!(weight >= 0 && weight <= 150)) bad.push("weight_lb should be between 0 and 150");
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) bad.push("quantity should be a whole number from 1 to 100");
    if (bad.length) { if (errors.length < 50) errors.push(`Line ${r._line}: ${bad.join("; ")}.`); continue; }
    if (!byId.has(r.order_id)) byId.set(r.order_id, []);
    byId.get(r.order_id).push({ name: r.item || "Item", l, w, h, weight, qty, upright: yes(r.upright), fragile: yes(r.fragile) });
  }
  let skipped = 0;
  const orders = [];
  for (const [id, lines] of byId) {
    const weight = lines.reduce((s, x) => s + x.weight * x.qty, 0);
    if (!lines.every(fitsLargest) || weight > 50) { skipped++; continue; }
    if (orders.length >= maxOrders) { errors.push(`Only the first ${maxOrders.toLocaleString("en-US")} orders are used.`); break; }
    orders.push({ id: orders.length + 1, ref: id, lines });
  }
  if (!records.length) errors.push("The file has a header but no rows.");
  return { orders, errors, skipped };
}
