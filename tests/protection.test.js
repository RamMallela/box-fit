import { test } from "node:test";
import assert from "node:assert/strict";
import * as CANNON from "cannon-es";
import { CLASSES, CLASS_ORDER, planOrder, wrapLines, chooseProtected, insideLining, expectedG, SAFETY, classOf } from "../docs/protection.js";
import { chooseCarton, vol } from "../docs/packer.js";
import { runDropTest } from "../docs/droptest.js";
import { ORDERS } from "../docs/orders.js";

const order = (name) => ORDERS.find((o) => o.name === name).lines;
const one = (fragility) => [{ name: "Thing", l: 6, w: 4, h: 3, weight: 1, qty: 1, fragility }];

test("each class gets protection that keeps the design drop under its rating", () => {
  for (const cls of CLASS_ORDER) {
    const { lining, plans: [p] } = planOrder(one(cls));
    const target = cls === "sturdy" ? CLASSES[cls].rating : CLASSES[cls].rating / SAFETY;
    assert.ok(p.expected <= target + 1e-9, `${cls}: ${p.expected.toFixed(1)} G planned vs ${target} G`);
    assert.ok(p.wrap >= CLASSES[cls].wrap && lining >= CLASSES[cls].lining);
    assert.equal(p.cushion, p.wrap + lining);
  }
});

test("sturdy goods get no wrap and no lining; fragile goods get carrier-level cushioning", () => {
  const s = planOrder(one("sturdy"));
  assert.equal(s.lining, 0);
  assert.equal(s.plans[0].wrap, 0);
  assert.equal(s.fill, "paper");
  const f = planOrder(one("fragile"));
  // UPS: at least 2 in between contents and the outer box. FedEx: wrap fragile items individually.
  assert.ok(f.lining >= 2);
  assert.ok(f.plans[0].wrap > 0);
  assert.equal(f.fill, "pillows");
});

test("a more fragile item never gets less cushion", () => {
  const cushions = CLASS_ORDER.map((c) => planOrder(one(c)).plans[0].cushion);
  for (let i = 1; i < cushions.length; i++) assert.ok(cushions[i] >= cushions[i - 1]);
  // And more cushion means less shock.
  assert.ok(expectedG(planOrder(one("fragile")).plans[0].omega) < expectedG(planOrder(one("sturdy")).plans[0].omega));
});

test("the lining is set by the most fragile item and shared by everything in the order", () => {
  const lines = [...one("sturdy"), ...one("fragile")];
  const plan = planOrder(lines);
  assert.equal(plan.lining, CLASSES.fragile.lining);
  // The sturdy item rides on the lining too, so it is cushioned without its own wrap.
  assert.equal(plan.plans[0].wrap, 0);
  assert.equal(plan.plans[0].cushion, plan.lining);
});

test("the older fragile flag still means fragile", () => {
  assert.equal(classOf({ fragile: true }), "fragile");
  assert.equal(classOf({}), "sturdy");
  assert.equal(classOf({ fragile: true, fragility: "delicate" }), "delicate");
});

test("wrapped items are bigger by the wrap on every side and keep their product size", () => {
  const [w] = wrapLines(one("fragile"));
  const t = w.wrap;
  assert.deepEqual([w.l, w.w, w.h], [6 + 2 * t, 4 + 2 * t, 3 + 2 * t]);
  assert.deepEqual(w.core, { l: 6, w: 4, h: 3, weight: 1 });
  assert.ok(w.weight > 1 && w.weight < 1.2);
});

test("a protected packing keeps every item inside the lining, without overlaps", () => {
  for (const o of ORDERS) {
    const r = chooseProtected(o.lines);
    const ships = r.carton ? [{ carton: r.carton, placed: r.placed }] : r.shipments ?? [];
    const d = r.protection.lining;
    for (const { carton: c, placed } of ships) {
      for (const p of placed) {
        assert.ok(p.x >= d - 1e-6 && p.y >= d - 1e-6 && p.z >= d - 1e-6, `${o.name}: ${p.name} is in the lining`);
        assert.ok(p.x + p.l <= c.l - d + 1e-6 && p.y + p.w <= c.w - d + 1e-6 && p.z + p.h <= c.h - d + 1e-6, `${o.name}: ${p.name} pokes into the lining`);
      }
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        const apart = a.x + a.l <= b.x + 1e-6 || b.x + b.l <= a.x + 1e-6 || a.y + a.w <= b.y + 1e-6 || b.y + b.w <= a.y + 1e-6 || a.z + a.h <= b.z + 1e-6 || b.z + b.h <= a.z + 1e-6;
        assert.ok(apart, `${o.name}: ${a.name} overlaps ${b.name}`);
      }
    }
  }
});

test("only products count as filling the carton: wrap, lining and fill are empty space", () => {
  const r = chooseProtected(order("Wine and glasses"));
  const products = order("Wine and glasses").reduce((s, l) => s + l.qty * l.l * l.w * l.h, 0);
  assert.ok(Math.abs(r.stats.itemVolume - products) < 1e-6);
  assert.ok(Math.abs(r.stats.fill - products / vol(r.carton)) < 1e-9);
  assert.ok(r.stats.packedVolume > r.stats.itemVolume);
});

test("protection costs carton size for breakables and nothing for sturdy orders", () => {
  const wine = order("Wine and glasses");
  assert.ok(vol(chooseProtected(wine).carton) > vol(chooseCarton(wine).carton));
  const running = order("Running gear");
  assert.equal(chooseProtected(running).carton.name, chooseCarton(running).carton.name);
});

test("marking an item more fragile can change the carton", () => {
  const lines = structuredClone(order("Book club"));
  const before = chooseProtected(lines).carton;
  lines[0].fragility = "fragile";
  const after = chooseProtected(lines).carton;
  assert.ok(vol(after) > vol(before), `${before.name} -> ${after.name}`);
});

test("glassware that breaks bare survives protected, in the drop test", () => {
  const lines = order("Wine and glasses");
  const bare = chooseCarton(lines);
  const rated = bare.placed.map((p) => ({ ...p, rating: CLASSES[classOf(lines[p.line])].rating }));
  const b = runDropTest(CANNON, bare.carton, rated);
  const prot = chooseProtected(lines);
  const inner = insideLining(prot.carton, prot.placed, prot.protection.lining);
  const p = runDropTest(CANNON, inner.carton, inner.placed, { protectedPack: true });
  assert.ok(b.items.filter((i) => i.rating === 40).every((i) => i.damaged), "bare glass should break");
  assert.ok(p.survived, "protected glass should survive");
  for (const i of p.items) assert.ok(i.peakG < i.rating / SAFETY + 5, `${i.name}: ${i.peakG.toFixed(0)} G`);
});

test("every sample order survives the drop test when protected", () => {
  for (const o of ORDERS) {
    const prot = chooseProtected(o.lines);
    if (!prot.carton) continue;
    const inner = insideLining(prot.carton, prot.placed, prot.protection.lining);
    const p = runDropTest(CANNON, inner.carton, inner.placed, { protectedPack: true });
    assert.ok(p.survived, `${o.name}: ${p.items.filter((i) => i.damaged).map((i) => i.name).join(", ")}`);
  }
});
