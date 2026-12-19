import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CARTONS, MAX_WEIGHT, chooseCarton, packInto, expand, orientations, stats, vol, ruledOut, RULES,
} from "../docs/packer.js";
import { ORDERS } from "../docs/orders.js";
import { generateOrders } from "../docs/lab.js";
import { assertValid } from "./helpers.js";

const EPS = 1e-6;

const shipmentsOf = (r) => (r.carton ? [{ carton: r.carton, placed: r.placed }] : r.shipments ?? []);

test("every sample order packs validly with every strategy", () => {
  for (const order of ORDERS) {
    for (const strategy of ["search", "largest", "listed"]) {
      const r = chooseCarton(order.lines, strategy);
      const ships = shipmentsOf(r);
      assert.ok(ships.length, `${order.name} found no carton`);
      assert.equal(ships.reduce((s, x) => s + x.placed.length, 0), expand(order.lines).length, `${order.name} lost items`);
      for (const s of ships) assertValid(s.carton, s.placed, order.lines);
    }
  }
});

test("search never needs a bigger carton than largest first or pick order", () => {
  for (const order of [...ORDERS, ...generateOrders(200, 11)]) {
    const s = chooseCarton(order.lines, "search");
    if (!s.carton) continue;
    for (const other of ["largest", "listed"]) {
      const o = chooseCarton(order.lines, other);
      if (o.carton) assert.ok(vol(s.carton) <= vol(o.carton), `${order.name ?? order.id}: search lost to ${other}`);
    }
  }
});

test("search beats largest first on orders the simple rule can't fit", () => {
  // Found by scanning generated orders: these need a reordering the sorting rules don't produce.
  let wins = 0;
  for (const order of generateOrders(400, 99)) {
    const s = chooseCarton(order.lines, "search");
    const l = chooseCarton(order.lines, "largest");
    if (s.carton && l.carton && vol(s.carton) < vol(l.carton)) {
      wins++;
      assertValid(s.carton, s.placed, order.lines);
    }
  }
  assert.ok(wins >= 10, `search only won ${wins} times`);
});

test("picks the smallest carton that works, and every smaller one was rejected", () => {
  const r = chooseCarton(ORDERS[0].lines, "search");
  assert.equal(r.tried.length, CARTONS.filter((c) => vol(c) < vol(r.carton)).length);
});

test("the floor really is a floor: every carton below it fails a necessary check", () => {
  for (const order of ORDERS) {
    const r = chooseCarton(order.lines, "search");
    if (!r.carton) continue;
    const items = expand(order.lines);
    for (const c of CARTONS.filter((c) => vol(c) < vol(r.floor))) assert.ok(ruledOut(c, items), `${c.name} isn't ruled out`);
    assert.ok(vol(r.floor) <= vol(r.carton));
  }
});

test("a single item that exactly fills a carton uses that carton", () => {
  const r = chooseCarton([{ name: "Cube", l: 6, w: 6, h: 6, weight: 1, qty: 1 }]);
  assert.equal(r.carton.name, "6 × 6 × 6");
  assert.equal(r.stats.fill, 1);
});

test("eight 3-inch cubes fill a 6-inch carton completely", () => {
  const lines = [{ name: "Block", l: 3, w: 3, h: 3, weight: 0.2, qty: 8 }];
  const r = chooseCarton(lines);
  assert.equal(r.carton.name, "6 × 6 × 6");
  assertValid(r.carton, r.placed, lines);
});

test("rotates a long item to fit", () => {
  const r = chooseCarton([{ name: "Slab", l: 3, w: 9, h: 6, weight: 1, qty: 1 }]);
  assert.equal(r.carton.name, "9 × 6 × 3");
  assert.equal(r.placed[0].h, 3);
});

test("never tips over a this-side-up item, even when that needs a bigger carton", () => {
  const lines = [{ name: "Bottle", l: 3, w: 3, h: 10, weight: 1, qty: 1, upright: true }];
  const r = chooseCarton(lines);
  assert.ok(r.carton.h >= 10);
  const lying = chooseCarton([{ ...lines[0], upright: false }]);
  assert.ok(vol(lying.carton) < vol(r.carton));
});

test("upright items only spin around the vertical axis", () => {
  assert.deepEqual(orientations({ l: 2, w: 3, h: 4, upright: true }), [[2, 3, 4], [3, 2, 4]]);
  assert.equal(orientations({ l: 2, w: 3, h: 4 }).length, 6);
  assert.equal(orientations({ l: 2, w: 2, h: 2 }).length, 1);
});

test("nothing is stacked on a fragile item", () => {
  // Two 6 x 6 x 3 slabs fill a 6-inch cube only by stacking.
  const one = [{ name: "Slab", l: 6, w: 6, h: 3, weight: 1, qty: 1 }, { name: "Glass", l: 6, w: 6, h: 3, weight: 1, qty: 1, fragile: true }];
  const r1 = chooseCarton(one);
  assert.equal(r1.carton.name, "6 × 6 × 6", "one fragile slab can still go on top");
  assert.ok(r1.placed.find((p) => p.fragile).z > 0, "the fragile slab ends up on top");
  assertValid(r1.carton, r1.placed, one);
  // Packed in pick order the glass goes in first, so the slab can't sit on it.
  assert.equal(packInto({ name: "cube", l: 6, w: 6, h: 6 }, expand([one[1], one[0]])).unplaced.length, 1);
  // Two fragile slabs can't stack at all, so they need a bigger carton.
  const two = [{ name: "Glass", l: 6, w: 6, h: 3, weight: 1, qty: 2, fragile: true }];
  const r2 = chooseCarton(two);
  assert.notEqual(r2.carton.name, "6 × 6 × 6");
  assertValid(r2.carton, r2.placed, two);
});

test("heavy items don't go on much lighter ones", () => {
  const tower = { name: "tower", l: 6, w: 6, h: 6 };
  const lines = [{ name: "Pillow", l: 6, w: 6, h: 3, weight: 0.5, qty: 1 }, { name: "Weight", l: 6, w: 6, h: 3, weight: 10, qty: 1 }];
  // In pick order the pillow goes in first and the weight can't go on it.
  assert.equal(packInto(tower, expand(lines)).unplaced.length, 1);
  // Search reorders: weight at the bottom, pillow on top.
  const r = chooseCarton(lines, "search", [tower]);
  assert.equal(r.carton.name, "tower");
  assert.equal(r.placed.find((p) => p.name === "Weight").z, 0);
  assertValid(tower, r.placed, lines);
});

test("doesn't balance a big box on a small one", () => {
  const carton = { name: "test", l: 6, w: 6, h: 6 };
  const lines = [{ name: "Small", l: 3, w: 3, h: 3, weight: 1, qty: 1 }, { name: "Plate", l: 6, w: 6, h: 1, weight: 1, qty: 1 }];
  const { placed } = packInto(carton, expand(lines));
  assertValid(carton, placed, lines);
});

test("orders over the weight limit are split across cartons", () => {
  const lines = ORDERS.find((o) => o.name.startsWith("Home gym")).lines;
  const r = chooseCarton(lines);
  assert.equal(r.reason, "split");
  assert.ok(r.shipments.length >= 2);
  for (const s of r.shipments) {
    assert.ok(s.stats.weight <= MAX_WEIGHT + EPS);
    assertValid(s.carton, s.placed, lines);
  }
  assert.equal(r.shipments.reduce((n, s) => n + s.placed.length, 0), expand(lines).length);
});

test("orders too big for the largest carton are split, not dropped", () => {
  const lines = [{ name: "Brick", l: 8, w: 4, h: 2.25, weight: 0.5, qty: 120 }];
  const r = chooseCarton(lines, "largest");
  assert.equal(r.reason, "split");
  assert.equal(r.shipments.reduce((n, s) => n + s.placed.length, 0), 120);
  for (const s of r.shipments) assertValid(s.carton, s.placed, lines);
});

test("reports an item too big for every carton", () => {
  const r = chooseCarton([{ name: "Surfboard", l: 80, w: 20, h: 4, weight: 9, qty: 1 }]);
  assert.equal(r.reason, "item-too-big");
  assert.equal(r.item.name, "Surfboard");
});

test("empty orders don't pick a carton", () => {
  assert.equal(chooseCarton([]).reason, "empty");
  assert.equal(chooseCarton([{ name: "x", l: 1, w: 1, h: 1, weight: 1, qty: 0 }]).reason, "empty");
});

test("billable weight is the larger of actual and dimensional weight", () => {
  const carton = { l: 12, w: 12, h: 12 };
  const light = stats(carton, [{ x: 0, y: 0, z: 0, l: 5, w: 5, h: 5, weight: 2.1 }]);
  assert.equal(light.dimWeight, 13); // 1728 / 139 = 12.4, rounded up
  assert.equal(light.billable, 13);
  const heavy = stats(carton, [{ x: 0, y: 0, z: 0, l: 5, w: 5, h: 5, weight: 20.2 }]);
  assert.equal(heavy.billable, 21);
});

test("center of gravity follows the weight", () => {
  const carton = { l: 10, w: 10, h: 10 };
  const centered = stats(carton, [{ x: 0, y: 0, z: 0, l: 10, w: 10, h: 2, weight: 4 }]);
  assert.ok(centered.offCenter < EPS);
  const corner = stats(carton, [{ x: 0, y: 0, z: 0, l: 2, w: 2, h: 2, weight: 4 }]);
  assert.ok(Math.abs(corner.offCenter - 0.8) < EPS);
});

test("is deterministic", () => {
  const a = chooseCarton(ORDERS[2].lines, "search");
  const b = chooseCarton(ORDERS[2].lines, "search");
  assert.deepEqual(a.placed, b.placed);
});

test("400 generated orders: every packing with every strategy obeys every rule", () => {
  let checked = 0;
  for (const order of generateOrders(400, 7)) {
    for (const strategy of ["search", "largest", "listed"]) {
      const r = chooseCarton(order.lines, strategy);
      const ships = shipmentsOf(r);
      assert.equal(ships.reduce((s, x) => s + x.placed.length, 0), expand(order.lines).length);
      for (const s of ships) assertValid(s.carton, s.placed, order.lines);
      checked++;
    }
  }
  assert.equal(checked, 1200);
});

test("every sorting rule keeps every item", () => {
  const items = expand(ORDERS[2].lines);
  for (const rule of Object.values(RULES)) assert.equal(rule.order(items).length, items.length);
});

test("the search replay keeps each item's name and flags, which the 3D view labels it with", () => {
  let traced = 0;
  for (const order of ORDERS) {
    const trace = [];
    chooseCarton(order.lines, "search", CARTONS, { trace });
    traced += trace.length; // an order split across cartons has no replay
    for (const e of trace) for (const p of e.placed) {
      assert.equal(typeof p.name, "string", `${order.name}: a replayed item has no name`);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.l) && p.uid !== undefined);
    }
  }
  assert.ok(traced > 0);
});
