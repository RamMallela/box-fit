// Trailer loading: pallets into a trailer for a multi-stop route, legal on every leg, under the
// equipment and rules you pick (53 or 48 ft dry van or a 53 ft reefer; sleeper or day cab; US,
// California, Canada or your own limits).
//
// The rules a load planner works to:
//  - Stops: the last stop is loaded first (at the nose), so each stop's pallets come off at the
//    doors without moving anyone else's freight.
//  - Floor: standard 48 x 40 in pallets, two across with the 40 in side along the trailer, so a
//    row is 40 in deep and 15 rows fit. A pallet can carry another if it's stackable, the pair fits
//    under the roof, and the top one is no heavier than the bottom one.
//  - Axles (US federal limits on the Interstate System, 23 CFR 658.17): 34,000 lb on each tandem
//    group, 80,000 lb gross; and 12,000 lb on the steer axle, the usual rating for a tractor's
//    front axle. Trailer tandems slide: moving them back shifts weight onto the tractor's drives,
//    and a kingpin-to-rear-axle limit caps how far back they go (40 ft in California, 41 ft in
//    many other states).
//  - Every leg: weight comes off at each stop, so axle loads change during the route. A load that
//    is legal leaving the warehouse can be illegal after the first delivery.
//
// Axle loads use the standard lever model: the trailer rests on the kingpin and the trailer tandem,
// so a weight w at distance x behind the kingpin puts w * x / d on the tandem (d: kingpin to tandem
// center) and the rest on the kingpin. The fifth wheel passes most of the kingpin load to the drives
// and some to the steer axle. Tare weights are typical for a sleeper tractor and a 53 ft van.

import { rng } from "./packer.js?v=3.6.1";
import { readTable, toCSV, yes } from "./csv.js?v=3.6.1";

/* ---------- Equipment and rules ---------- */

/**
 * Trailers. Inside dimensions in inches (x from the inside of the nose wall), weights in pounds.
 * kingpin: from the inside nose wall. slider: kingpin to rear trailer axle, by the slider's holes.
 * tare and tareCenter: empty weight and where it sits. A reefer is heavier and nose-heavy (the
 * refrigeration unit hangs on the nose), with thicker walls and a lower roof.
 */
export const TRAILERS = {
  van53: { name: "53 ft dry van", length: 630, width: 98, height: 108, kingpin: 36, tare: 14000, tareCenter: 330, slider: { min: 432, max: 492, step: 6, spread: 49, listed: 456 }, reefer: false },
  van48: { name: "48 ft dry van", length: 570, width: 98, height: 108, kingpin: 36, tare: 13000, tareCenter: 300, slider: { min: 396, max: 456, step: 6, spread: 49, listed: 426 }, reefer: false },
  reefer53: { name: "53 ft reefer", length: 616, width: 97, height: 104, kingpin: 30, tare: 16200, tareCenter: 290, slider: { min: 432, max: 492, step: 6, spread: 49, listed: 456 }, reefer: true },
};

/**
 * Tractors. Empty axle weights without fuel; fuel adds gallons x 7.1 lb, split between steer and
 * drives by where the tanks sit. wheelbase: steer axle to drive tandem center. fifthWheel: how far
 * the kingpin sits ahead of the drive tandem center, which sets the steer axle's share of the
 * kingpin load (fifthWheel / wheelbase).
 */
export const TRACTORS = {
  sleeper: { name: "Sleeper cab", steer: 8935, drives: 7435, fuelGal: 300, fuelSteer: 0.5, wheelbase: 240, fifthWheel: 16.8, driveSpread: 52 },
  daycab: { name: "Day cab", steer: 8300, drives: 6200, fuelGal: 200, fuelSteer: 0.45, wheelbase: 175, fifthWheel: 16.8, driveSpread: 52 },
};
export const DIESEL_LB_PER_GAL = 7.1;

/**
 * Rule sets. Limits in pounds; kpra: the longest kingpin-to-rear-axle distance allowed (inches,
 * null for no limit beyond the slider). bridge: apply the Federal Bridge Formula.
 *  - US: 23 CFR 658.17, 34,000 lb per tandem and 80,000 lb gross on the Interstate System, plus the
 *    Bridge Formula; 12,000 lb on the steer axle (its usual rating); many states cap kingpin to rear
 *    axle at 41 ft.
 *  - California: the same, with the kingpin to rear axle capped at 40 ft.
 *  - Canada: the federal-provincial Memorandum of Understanding on interprovincial weights:
 *    5,500 kg steer, 17,000 kg per tandem, 39,500 kg gross for a 5-axle tractor semitrailer.
 */
export const RULES = {
  us: { name: "US, most states", steer: 12000, drives: 34000, trailer: 34000, gross: 80000, kpra: 492, bridge: true },
  ca: { name: "California", steer: 12000, drives: 34000, trailer: 34000, gross: 80000, kpra: 480, bridge: true },
  canada: { name: "Canada, interprovincial", steer: 12125, drives: 37478, trailer: 37478, gross: 87083, kpra: null, bridge: false },
};

/**
 * A complete rig: trailer, tractor, fuel (0 to 1) and rules. rules may be a key of RULES or a
 * custom object with the same fields.
 */
export function makeRig({ trailer = "van53", tractor = "sleeper", fuel = 1, rules = "us" } = {}) {
  const T = { ...TRAILERS[trailer] ?? TRAILERS.van53, id: trailer };
  const C = TRACTORS[tractor] ?? TRACTORS.sleeper;
  const R = typeof rules === "string" ? { ...(RULES[rules] ?? RULES.us), id: rules } : { name: "Custom", id: "custom", ...rules };
  const f = Math.min(1, Math.max(0, fuel));
  const fuelLb = C.fuelGal * DIESEL_LB_PER_GAL * f;
  const rearMax = Math.min(T.slider.max, R.kpra ?? Infinity);
  return {
    trailer: T,
    tractor: { ...C, id: tractor, steerEmpty: C.steer + C.fuelSteer * fuelLb, drivesEmpty: C.drives + (1 - C.fuelSteer) * fuelLb, steerShare: C.fifthWheel / C.wheelbase, fuelLb },
    fuel: f,
    rules: R,
    limits: { steer: R.steer, drives: R.drives, trailer: R.trailer, gross: R.gross },
    slider: { ...T.slider, rearMax: Math.max(T.slider.min, rearMax) },
    rows: Math.floor(T.length / 40),
  };
}
export const DEFAULT_RIG = makeRig();

/** Federal Bridge Formula: W = 500 (L N / (N - 1) + 12 N + 36), L in feet, to the nearest 500 lb. */
export const bridgeW = (Lft, N) => Math.round((500 * ((Lft * N) / (N - 1) + 12 * N + 36)) / 500) * 500;

/**
 * Where the axles are, in inches behind the kingpin (negative: ahead of it), for a slider setting.
 */
export function axlePositions(rig, rear) {
  const C = rig.tractor;
  const drive = C.fifthWheel; // drive tandem center, behind the kingpin
  return {
    steer: drive - C.wheelbase,
    driveFront: drive - C.driveSpread / 2,
    driveRear: drive + C.driveSpread / 2,
    trailerFront: rear - rig.trailer.slider.spread,
    trailerRear: rear,
  };
}

/**
 * The limits that apply at a slider setting: the rule's axle and gross limits, lowered by the
 * Bridge Formula where it applies. Two groups decide it on a 5-axle rig: all five axles (gross),
 * and the drive and trailer tandems together ("inner bridge"). Two tandems 36 ft or more apart may
 * carry 34,000 lb each even where the formula gives less (the FHWA's exception).
 */
export function limitsAt(rig, rear) {
  const L = { ...rig.limits };
  if (!rig.rules.bridge) return L;
  const a = axlePositions(rig, rear);
  const outerFt = (a.trailerRear - a.steer) / 12, innerFt = (a.trailerRear - a.driveFront) / 12;
  L.gross = Math.min(L.gross, bridgeW(outerFt, 5));
  const inner = bridgeW(innerFt, 4);
  L.inner = innerFt >= 36 ? Math.max(inner, L.drives + L.trailer) : inner;
  L.inner = Math.min(L.inner, L.drives + L.trailer);
  L.innerFt = innerFt; L.outerFt = outerFt;
  return L;
}

// The default rig, as constants (the 53 ft van, sleeper tractor with full tanks, US rules).
export const TRAILER = DEFAULT_RIG.trailer;
export const TRACTOR = { steer: DEFAULT_RIG.tractor.steerEmpty, drives: DEFAULT_RIG.tractor.drivesEmpty, steerShare: DEFAULT_RIG.tractor.steerShare };
export const LIMITS = DEFAULT_RIG.limits;
/** Kingpin to rear trailer axle, in inches, by the slider's holes; the tandem's center is half a spread ahead. */
export const SLIDER = { ...TRAILER.slider, california: RULES.ca.kpra };
export const PALLET = { along: 40, across: 48 };
export const ROWS = DEFAULT_RIG.rows; // 15

/* ---------- Units: a pallet, or a stack of two ---------- */

/** Can top go on bottom? */
export const canStack = (bottom, top, roof = TRAILER.height) =>
  bottom.stackable && bottom.height + top.height <= roof && top.weight <= bottom.weight;

const unit = (pallets) => ({
  pallets,
  stop: pallets[0].stop,
  weight: pallets.reduce((s, p) => s + p.weight, 0),
  height: pallets.reduce((s, p) => s + p.height, 0),
});

/**
 * Turns a stop's pallets into floor units, stacking only as much as needed to fit `rowsAllowed` rows.
 * smart: heaviest stackable bottoms carry the lightest tops that fit; otherwise, pairs in list order.
 */
function stackStop(pallets, rowsAllowed, smart, roof) {
  let units = pallets.map((p) => unit([p]));
  const rowsOf = () => Math.ceil(units.length / 2);
  while (rowsOf() > rowsAllowed) {
    let pair = null;
    const singles = units.filter((u) => u.pallets.length === 1);
    if (smart) {
      const bottoms = singles.filter((u) => u.pallets[0].stackable).sort((a, b) => b.weight - a.weight);
      const tops = [...singles].sort((a, b) => a.weight - b.weight);
      outer: for (const b of bottoms) for (const t of tops) if (t !== b && canStack(b.pallets[0], t.pallets[0], roof)) { pair = [b, t]; break outer; }
    } else {
      outer: for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) {
        const a = singles[i], b = singles[j];
        if (canStack(a.pallets[0], b.pallets[0], roof)) { pair = [a, b]; break outer; }
        if (canStack(b.pallets[0], a.pallets[0], roof)) { pair = [b, a]; break outer; }
      }
    }
    if (!pair) return null;
    units = units.filter((u) => u !== pair[0] && u !== pair[1]);
    units.push(unit([pair[0].pallets[0], pair[1].pallets[0]]));
  }
  return units;
}

/** Rows for one stop: pairs of units, left and right. smart: pair similar weights, alternating the heavier side. */
function rowsFor(units, smart, flip = false) {
  const list = smart ? [...units].sort((a, b) => b.weight - a.weight) : units;
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    let [l, r] = [list[i], list[i + 1] ?? null];
    // Alternate which side gets the heavier unit, so left and right stay level overall.
    if (smart && r && ((rows.length % 2 === 1) !== flip)) [l, r] = [r, l];
    rows.push({ stop: list[i].stop, left: l, right: r, weight: l.weight + (r ? r.weight : 0) });
  }
  return rows;
}

/* ---------- Axle loads ---------- */

/** Axle loads for a payload given as [{ weight, x }] (x: center, inches from the nose) and a slider setting. */
export function axleLoads(payload, rear, rig = DEFAULT_RIG) {
  const T = rig.trailer, C = rig.tractor;
  const K = T.kingpin;
  const d = rear - T.slider.spread / 2; // kingpin to tandem center
  let tandem = 0, kingpin = 0, weight = 0;
  for (const p of [...payload, { weight: T.tare, x: T.tareCenter }]) {
    const share = (p.x - K) / d;
    tandem += p.weight * share;
    kingpin += p.weight * (1 - share);
  }
  for (const p of payload) weight += p.weight;
  const steer = C.steerEmpty + C.steerShare * kingpin;
  const drives = C.drivesEmpty + (1 - C.steerShare) * kingpin;
  return { steer, drives, trailer: tandem, inner: drives + tandem, gross: steer + drives + tandem, payload: weight };
}

/** Each axle's load as a share of its limit, and the pounds over. limits.inner, if given, is the Bridge Formula's drives + trailer limit. */
export function check(loads, limits = LIMITS) {
  const over = {}, util = {};
  const keys = ["steer", "drives", "trailer", "gross", ...(limits.inner ? ["inner"] : [])];
  for (const k of keys) {
    util[k] = loads[k] / limits[k];
    over[k] = Math.max(0, loads[k] - limits[k]);
  }
  const overTotal = keys.reduce((s, k) => s + over[k], 0);
  return { util, over, ok: overTotal < 0.5, overTotal, maxUtil: Math.max(...keys.map((k) => util[k])), limits };
}

/* ---------- Plans ---------- */

const stopsOf = (pallets) => [...new Set(pallets.map((p) => p.stop))].sort((a, b) => a - b);

/** Lays rows nose to doors starting at the front gap, and checks every leg of the route. */
function evaluate(rowsNoseToDoor, gap, rear, stops, rig) {
  const limits = limitsAt(rig, rear);
  const placed = rowsNoseToDoor.map((r, i) => ({ ...r, x: gap + i * PALLET.along + PALLET.along / 2 }));
  const legs = [];
  for (let k = 0; k < stops.length; k++) {
    const onboard = placed.filter((r) => r.stop > (k === 0 ? -Infinity : stops[k - 1]));
    const loads = axleLoads(onboard.map((r) => ({ weight: r.weight, x: r.x })), rear, rig);
    legs.push({ label: k === 0 ? "Leaving the warehouse" : `After stop ${stops[k - 1]}`, toStop: stops[k], loads, ...check(loads, limits) });
  }
  const worst = legs.reduce((a, b) => (b.maxUtil > a.maxUtil ? b : a));
  const overTotal = legs.reduce((s, l) => s + l.overTotal, 0);
  return { placed, legs, limits, ok: overTotal < 0.5, overTotal, maxUtil: worst.maxUtil, worstLeg: worst.label };
}

/**
 * Assigns each row's units to the left and right so the trailer stays level side to side: rows
 * with the biggest difference go first, heavier unit to the currently lighter side. A row with one
 * unit puts it on the lighter side. Sides don't change axle loads, only lateral balance.
 */
function balanceSides(placed) {
  let L = 0, R = 0;
  const order = [...placed].sort((a, b) => Math.abs(b.left.weight - (b.right?.weight ?? 0)) - Math.abs(a.left.weight - (a.right?.weight ?? 0)));
  for (const r of order) {
    const units = [r.left, r.right].filter(Boolean).sort((a, b) => b.weight - a.weight);
    const [heavy, light] = units;
    if (L <= R) { r.left = heavy; r.right = light ?? null; } else { r.right = heavy; r.left = light ?? null; }
    L += r.left?.weight ?? 0;
    R += r.right?.weight ?? 0;
  }
  return placed;
}

/** Left/right balance: total pounds on each side, and the largest single-row difference. */
function lateral(placed) {
  let L = 0, R = 0, worst = 0;
  for (const r of placed) {
    const l = r.left ? r.left.weight : 0, rt = r.right ? r.right.weight : 0;
    L += l; R += rt;
    worst = Math.max(worst, Math.abs(l - rt));
  }
  return { left: L, right: R, imbalance: Math.abs(L - R), worstRow: worst };
}

/**
 * Plans a load. strategy: "optimized" or "listed" (as the manifest lists it, tandems in the middle).
 * opts.rig: the equipment and rules (makeRig); opts.california: shorthand for the California rules.
 * Returns { ok, fits, rows (nose to doors, with x), legs, rear, gap, lateral, stacks, units, reason? }.
 */
export function planLoad(pallets, strategy = "optimized", { california = false, rig = null } = {}) {
  rig = rig ?? (california ? makeRig({ rules: "ca" }) : DEFAULT_RIG);
  const T = rig.trailer, ROWS = rig.rows, roof = T.height;
  const smart = strategy === "optimized";
  const stops = stopsOf(pallets);
  if (!pallets.length) return { fits: false, reason: "empty", legs: [], rows: [] };
  const tall = pallets.filter((p) => p.height > roof);
  if (tall.length) return { fits: false, reason: "too-tall", tall: tall.length, roof, legs: [], rows: [] };
  // Stack only as much as the floor needs. Rows needed per stop shrink stop by stop, last stop first.
  const byStop = new Map(stops.map((s) => [s, pallets.filter((p) => p.stop === s)]));
  const unitsByStop = new Map(stops.map((s) => [s, byStop.get(s).map((p) => unit([p]))]));
  let rowsNeeded = () => stops.reduce((n, s) => n + Math.ceil(unitsByStop.get(s).length / 2), 0);
  // Stack in the stops that save a row soonest: largest stops first.
  const order = [...stops].sort((a, b) => byStop.get(b).length - byStop.get(a).length);
  for (const s of order) {
    if (rowsNeeded() <= ROWS) break;
    const others = rowsNeeded() - Math.ceil(unitsByStop.get(s).length / 2);
    const allowed = Math.max(1, ROWS - others);
    let best = null;
    for (let r = Math.ceil(byStop.get(s).length / 2); r >= allowed; r--) {
      const u = stackStop(byStop.get(s), r, smart, roof);
      if (!u) break;
      best = u;
    }
    if (best) unitsByStop.set(s, best);
  }
  if (rowsNeeded() > ROWS) {
    const floor = stops.reduce((n, s) => n + Math.ceil(byStop.get(s).length / 2), 0);
    return { fits: false, reason: "too-many", rowsNeeded: rowsNeeded(), floorRows: floor, rowsAvailable: ROWS, legs: [], rows: [] };
  }
  // Rows for each stop; last stop at the nose.
  const nose = [...stops].reverse();
  const rears = [];
  for (let r = T.slider.min; r <= rig.slider.rearMax; r += T.slider.step) rears.push(r);
  const stacks = [...unitsByStop.values()].flat().filter((u) => u.pallets.length > 1).length;

  if (!smart) {
    const rows = nose.flatMap((s) => rowsFor(unitsByStop.get(s), false));
    const rear = Math.min(T.slider.listed, rig.slider.rearMax); // a middle hole: wherever the last driver left it
    const ev = evaluate(rows, 0, rear, stops, rig);
    return { fits: true, strategy, rig, rear, gap: 0, rows: ev.placed, legs: ev.legs, limits: ev.limits, ok: ev.ok, overTotal: ev.overTotal, maxUtil: ev.maxUtil, worstLeg: ev.worstLeg, lateral: lateral(ev.placed), stacks, stops };
  }

  // Optimized: try each stop's rows heavy-first toward the nose or toward the doors, every slider
  // hole, and every front gap in 6-inch steps. Prefer, in order: legal on every leg; freight tight
  // against the nose (a gap needs blocking); the most headroom on the most loaded axle.
  const perStop = nose.map((s) => {
    const base = rowsFor(unitsByStop.get(s), true);
    const heavyFront = [...base].sort((a, b) => b.weight - a.weight);
    return [heavyFront, [...heavyFront].reverse()];
  });
  const S = perStop.length;
  const combos = S <= 8 ? 1 << S : 2;
  const totalRows = perStop.reduce((n, p) => n + p[0].length, 0);
  const free = T.length - totalRows * PALLET.along;
  let best = null;
  for (let m = 0; m < combos; m++) {
    const rows = perStop.flatMap((p, i) => p[S <= 8 ? (m >> i) & 1 : m]);
    for (const rear of rears) {
      for (let gap = 0; gap <= free; gap += 6) {
        const ev = evaluate(rows, gap, rear, nose.length ? stops : [], rig);
        const cost = ev.overTotal * 10 + (gap > 0 ? 0.35 + (0.3 * gap) / T.length : 0) + ev.maxUtil;
        if (!best || cost < best.cost - 1e-9) best = { cost, ev, rear, gap };
      }
    }
  }
  const { ev, rear, gap } = best;
  balanceSides(ev.placed);
  return { fits: true, strategy, rig, rear, gap, rows: ev.placed, legs: ev.legs, limits: ev.limits, ok: ev.ok, overTotal: ev.overTotal, maxUtil: ev.maxUtil, worstLeg: ev.worstLeg, lateral: lateral(ev.placed), stacks, stops };
}

/* ---------- Manifests ---------- */

/** Sample manifests: realistic pallet weights and heights for each kind of freight. */
export const FREIGHT = {
  // Freight built to double-stack is kept low: two of them must fit under a 108 in roof.
  beverage: { desc: "Bottled water", w: [1900, 2250], h: [46, 52], stackable: true },
  soda: { desc: "Canned soda", w: [1700, 2100], h: [46, 52], stackable: true },
  dry: { desc: "Canned goods", w: [1100, 1500], h: [44, 52], stackable: true },
  cereal: { desc: "Cereal and snacks", w: [350, 600], h: [48, 56], stackable: false },
  paper: { desc: "Paper towels", w: [300, 450], h: [50, 56], stackable: false },
  appliance: { desc: "Small appliances", w: [500, 800], h: [44, 52], stackable: true },
  apparel: { desc: "Apparel cartons", w: [400, 650], h: [42, 50], stackable: true },
  tile: { desc: "Ceramic tile", w: [2600, 3000], h: [34, 40], stackable: false },
  cement: { desc: "Bagged cement", w: [2800, 3200], h: [40, 46], stackable: false },
  lumber: { desc: "Lumber bundle", w: [1600, 2000], h: [30, 36], stackable: true },
};
function make(seed, spec) {
  const random = rng(seed);
  const u = ([a, b]) => Math.round((a + (b - a) * random()) / 10) * 10;
  const out = [];
  for (const [stop, kinds] of spec) {
    for (const [kind, n] of kinds) {
      const f = FREIGHT[kind];
      for (let i = 0; i < n; i++) out.push({ id: `S${stop}-${out.length + 1}`, stop, desc: f.desc, weight: u(f.w), height: u(f.h) / 1, stackable: f.stackable });
    }
  }
  return out.map((p) => ({ ...p, height: Math.round(p.height) }));
}
export const MANIFESTS = [
  { name: "Grocery, 4 stops", about: "Water, canned goods and light snacks for four stores.",
    pallets: make(11, [[1, [["beverage", 3], ["dry", 2], ["cereal", 2]]], [2, [["beverage", 4], ["dry", 2], ["cereal", 1]]], [3, [["soda", 2], ["dry", 3], ["paper", 2]]], [4, [["beverage", 3], ["soda", 2], ["cereal", 2]]]]) },
  { name: "Beverages, heavy", about: "A near-maximum load of drinks for two customers.",
    pallets: make(23, [[1, [["beverage", 10]]], [2, [["soda", 12]]]]) },
  { name: "Building supplies", about: "Dense, heavy pallets that fill only part of the floor.",
    pallets: make(37, [[1, [["tile", 5]]], [2, [["cement", 4], ["lumber", 2]]], [3, [["tile", 3]]]]) },
  { name: "Retail, 6 stops", about: "Mixed general merchandise; more pallets than floor spots, so some must stack.",
    pallets: make(53, [[1, [["apparel", 4], ["paper", 2]]], [2, [["appliance", 5], ["cereal", 1]]], [3, [["apparel", 6]]], [4, [["dry", 4], ["paper", 2]]], [5, [["appliance", 4], ["apparel", 2]]], [6, [["dry", 3], ["cereal", 3]]]]) },
];

export const MANIFEST_COLUMNS = ["stop", "pallet_id", "weight_lb", "height_in", "stackable", "description"];

/** A manifest as CSV, for the template download. */
export const manifestCSV = (pallets) => toCSV([MANIFEST_COLUMNS, ...pallets.map((p) => [p.stop, p.id, p.weight, p.height, p.stackable ? "yes" : "no", p.desc])]);

/**
 * Reads a pallet manifest CSV. Returns { pallets, errors: [string] }: every problem, with its line.
 * Required: stop, weight_lb, height_in. Optional: pallet_id, stackable (yes/no, default no), description.
 */
export function readManifest(text, rig = DEFAULT_RIG) {
  const T = rig.trailer, max = rig.rows * 4;
  const { header, records } = readTable(text);
  const errors = [];
  for (const col of ["stop", "weight_lb", "height_in"]) if (!header.includes(col)) errors.push(`The header needs a "${col}" column. Expected columns: ${MANIFEST_COLUMNS.join(", ")}.`);
  if (errors.length) return { pallets: [], errors };
  const pallets = [];
  for (const r of records) {
    const stop = Number(r.stop), weight = Number(r.weight_lb), height = Number(r.height_in);
    const bad = [];
    if (!Number.isInteger(stop) || stop < 1 || stop > 20) bad.push("stop should be a whole number from 1 to 20");
    if (!(weight > 0 && weight <= 4000)) bad.push("weight_lb should be between 1 and 4,000");
    if (!(height > 0 && height <= T.height)) bad.push(`height_in should be between 1 and ${T.height} (the ${T.name}'s inside height)`);
    if (bad.length) { errors.push(`Line ${r._line}: ${bad.join("; ")}.`); continue; }
    pallets.push({ id: r.pallet_id || `P${pallets.length + 1}`, stop, weight, height, stackable: yes(r.stackable), desc: r.description || "Pallet" });
  }
  if (!records.length) errors.push("The file has a header but no pallets.");
  if (pallets.length > max) errors.push(`That's ${pallets.length} pallets; a ${T.name} holds at most ${max} (${rig.rows * 2} floor spots, stacked two high).`);
  // Renumber stops 1..n in delivery order, keeping the file's order of stops.
  const stops = [...new Set(pallets.map((p) => p.stop))].sort((a, b) => a - b);
  for (const p of pallets) p.stop = stops.indexOf(p.stop) + 1;
  return { pallets, errors };
}
