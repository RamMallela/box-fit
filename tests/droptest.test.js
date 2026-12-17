import { test } from "node:test";
import assert from "node:assert/strict";
import * as CANNON from "cannon-es";
import { runDropTest, fillEffect, FRAGILITY, SEQUENCE } from "../docs/droptest.js";
import { chooseCarton, packInto, expand, CARTONS } from "../docs/packer.js";
import { ORDERS } from "../docs/orders.js";

const order = (name) => ORDERS.find((o) => o.name === name).lines;
const packed = (name) => chooseCarton(order(name), "search");
const largest = CARTONS[CARTONS.length - 1];

test("fragile glassware breaks without void fill and survives with it", () => {
  const r = packed("Wine and glasses");
  const bare = runDropTest(CANNON, r.carton, r.placed, { voidFill: false });
  const filled = runDropTest(CANNON, r.carton, r.placed, { voidFill: true });
  assert.ok(bare.items.filter((i) => i.fragile).every((i) => i.damaged), "bare glass should break");
  assert.ok(filled.survived, "cushioned glass should survive");
  for (const i of filled.items) assert.ok(i.peakG < FRAGILITY.fragile);
});

test("sturdy items survive a bare drop that breaks glass", () => {
  const r = packed("Coffee lover");
  const bare = runDropTest(CANNON, r.carton, r.placed, { voidFill: false });
  const sturdy = bare.items.filter((i) => !i.fragile && i.name.startsWith("Coffee beans"));
  assert.ok(sturdy.length && sturdy.every((i) => !i.damaged));
  assert.ok(bare.items.find((i) => i.name.startsWith("French press")).damaged);
});

test("void fill lowers every item's peak shock", () => {
  for (const name of ["Coffee lover", "Yoga gift", "Book club"]) {
    const r = packed(name);
    const bare = runDropTest(CANNON, r.carton, r.placed, { voidFill: false });
    const filled = runDropTest(CANNON, r.carton, r.placed, { voidFill: true });
    for (const [a, b] of bare.items.map((x, i) => [x, filled.items[i]])) assert.ok(b.peakG < a.peakG, `${name}: ${a.name}`);
  }
});

test("void fill needs room: a carton packed full gets little cushioning", () => {
  assert.equal(fillEffect(0), 0);
  assert.equal(fillEffect(0.2), 0.5);
  assert.equal(fillEffect(0.6), 1);
  // Eight 3-inch cubes fill a 6-inch carton completely: fill can't help at all.
  const lines = [{ name: "Block", l: 3, w: 3, h: 3, weight: 0.5, qty: 8 }];
  const r = chooseCarton(lines);
  const bare = runDropTest(CANNON, r.carton, r.placed, { voidFill: false });
  const filled = runDropTest(CANNON, r.carton, r.placed, { voidFill: true });
  assert.equal(filled.cushioning, 0);
  for (const [a, b] of bare.items.map((x, i) => [x, filled.items[i]])) assert.ok(Math.abs(a.peakG - b.peakG) < 1e-9);
});

test("items stay inside the carton through every phase", () => {
  const r = packed("Yoga gift");
  const out = runDropTest(CANNON, r.carton, r.placed, { voidFill: false });
  const half = { x: r.carton.l / 2 + 0.6, y: r.carton.h / 2 + 0.6, z: r.carton.w / 2 + 0.6 };
  for (const f of out.frames) {
    const [cx, cy, cz, qx, qy, qz, qw] = f.c;
    for (const p of f.it) {
      // Item center relative to the carton, rotated into the carton's frame (inverse quaternion).
      const d = [p[0] - cx, p[1] - cy, p[2] - cz];
      const ix = -qx, iy = -qy, iz = -qz;
      const tx = 2 * (iy * d[2] - iz * d[1]), ty = 2 * (iz * d[0] - ix * d[2]), tz = 2 * (ix * d[1] - iy * d[0]);
      const local = [d[0] + qw * tx + (iy * tz - iz * ty), d[1] + qw * ty + (iz * tx - ix * tz), d[2] + qw * tz + (ix * ty - iy * tx)];
      assert.ok(Math.abs(local[0]) < half.x && Math.abs(local[1]) < half.y && Math.abs(local[2]) < half.z, "an item escaped the carton");
    }
  }
});

test("records every phase and frames for playback", () => {
  const r = packed("Book club");
  const out = runDropTest(CANNON, r.carton, r.placed);
  assert.deepEqual(out.phases.map((p) => p.label), SEQUENCE.map((s) => s.label));
  assert.ok(out.frames.length > 100);
  assert.equal(out.frames[0].it.length, r.placed.length);
  for (let i = 1; i < out.frames.length; i++) assert.ok(out.frames[i].t > out.frames[i - 1].t);
});

test("is deterministic", () => {
  const r = packed("Coffee lover");
  const a = runDropTest(CANNON, r.carton, r.placed, { voidFill: true });
  const b = runDropTest(CANNON, r.carton, r.placed, { voidFill: true });
  assert.deepEqual(a.items, b.items);
});

test("an oversized carton without fill lets items fly around more", () => {
  // Same items, right-sized versus the largest carton: loose items travel farther inside.
  const items = expand(order("Coffee lover"));
  const tight = packed("Coffee lover");
  const loose = packInto(largest, items);
  const travel = (res) => {
    const first = res.frames[0], last = res.frames[res.frames.length - 1];
    const rel = (f, k) => [f.it[k][0] - f.c[0], f.it[k][1] - f.c[1], f.it[k][2] - f.c[2]];
    return first.it.reduce((s, _, k) => { const a = rel(first, k), b = rel(last, k); return s + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }, 0);
  };
  const t = travel(runDropTest(CANNON, tight.carton, tight.placed));
  const l = travel(runDropTest(CANNON, largest, loose.placed));
  assert.ok(l > t, `loose ${l.toFixed(1)} in vs tight ${t.toFixed(1)} in`);
});
