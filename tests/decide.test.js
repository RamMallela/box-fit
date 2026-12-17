import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import * as CANNON from "cannon-es";
import { decide, costOf, damageProbability, expectedDamage, phi, COSTS } from "../docs/decide.js";
import { createRiskModel } from "../docs/model.js";
import { FEATURES, itemFeatures } from "../docs/features.js";
import { packOption, dropInput, OPTION_ORDER, planOption, cushionItems } from "../docs/protection.js";
import { runDropTest, randomSequence, cushionShock } from "../docs/droptest.js";
import { rng } from "../docs/packer.js";
import { ORDERS } from "../docs/orders.js";

const order = (name) => ORDERS.find((o) => o.name === name).lines;
const modelPath = new URL("../docs/model/risk-model.json", import.meta.url);
const parityPath = new URL("./fixtures/risk-model-parity.json", import.meta.url);
const model = existsSync(modelPath) ? JSON.parse(readFileSync(modelPath, "utf8")) : null;

// A stand-in predictor: the physics formula, with a fixed spread. Decisions must work with any predictor.
const formula = (rows) => rows.map((r) => ({ mu: r[FEATURES.indexOf("log_expected_g")], sigma: 0.3 }));

test("the normal CDF is accurate", () => {
  assert.ok(Math.abs(phi(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(phi(1.959964) - 0.975) < 1e-6);
  assert.ok(Math.abs(phi(-1) - 0.158655) < 1e-6);
});

test("damage probability rises with predicted shock and falls with the rating", () => {
  assert.ok(Math.abs(damageProbability(Math.log(40), 0.3, 40) - 0.5) < 1e-6);
  assert.ok(damageProbability(Math.log(60), 0.3, 40) > damageProbability(Math.log(30), 0.3, 40));
  assert.ok(damageProbability(Math.log(60), 0.3, 115) < damageProbability(Math.log(60), 0.3, 40));
});

test("expected damage adds item values and one reshipment if anything breaks", () => {
  const e = expectedDamage([{ p: 0.5, value: 10 }, { p: 0.5, value: 30 }], 20);
  assert.equal(e.items, 20);
  assert.equal(e.pAny, 0.75);
  assert.equal(e.total, 20 + 0.75 * 20);
});

test("more protection costs more to pack", () => {
  const lines = order("Wine and glasses");
  const cost = Object.fromEntries(OPTION_ORDER.map((o) => [o, costOf(packOption(lines, o))]));
  assert.ok(cost.bare.materials === 0 && cost.fill.materials > 0);
  assert.ok(cost.protected.materials > cost.wrap.materials);
  assert.ok(cost.protected.labor > cost.bare.labor);
});

test("every option's feature rows have the model's columns, and finite values", () => {
  for (const o of ORDERS.slice(0, 6)) {
    for (const opt of OPTION_ORDER) {
      const r = packOption(o.lines, opt);
      if (!r.carton) continue;
      const rows = itemFeatures(r, o.lines);
      assert.equal(rows.length, r.placed.length);
      for (const row of rows) {
        assert.equal(row.length, FEATURES.length);
        assert.ok(row.every(Number.isFinite), `${o.name} ${opt}`);
      }
    }
  }
});

test("cushion grows with wrap, lining and filled space, and is zero bare", () => {
  const lines = order("Coffee lover");
  const by = Object.fromEntries(OPTION_ORDER.map((o) => [o, packOption(lines, o)]));
  for (const p of by.bare.placed) assert.equal(p.cushion, 0);
  const avg = (r) => r.placed.reduce((s, p) => s + p.cushion, 0) / r.placed.length;
  assert.ok(avg(by.protected) > avg(by.wrap) && avg(by.wrap) > avg(by.bare));
  // A gap filled with pillows counts for less than the same thickness of fitted lining.
  const plan = { ...planOption(lines, "fill"), fill: "pillows", lining: 0 };
  const [p] = cushionItems({ l: 10, w: 10, h: 10 }, [{ x: 3, y: 3, z: 3, l: 4, w: 4, h: 4, wrap: 0 }], plan);
  assert.ok(p.cushion > 0 && p.cushion < 3);
});

test("cushion curves: too stiff for light items, bottoming out for heavy ones", () => {
  const dv = [0, 4, 0], area = 0.03;
  const g = (t, kg) => cushionShock(dv, [area, area, area], t, kg);
  // On 2 in of cushion, a mid-weight item takes the least shock: lighter is too stiff, heavier bottoms out.
  const light = g(2, 0.1), mid = g(2, 1.5), heavy = g(2, 12);
  assert.ok(mid < light && mid < heavy, `${light.toFixed(0)} / ${mid.toFixed(0)} / ${heavy.toFixed(0)} G`);
  // More cushion never hurts a heavy item.
  assert.ok(g(4, 12) < g(2, 12));
});

test("randomized handling varies the drops but is repeatable from its seed", () => {
  const a = randomSequence(rng(5)), b = randomSequence(rng(5)), c = randomSequence(rng(6));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const s of a.filter((x) => x.kind === "drop")) assert.ok(s.height >= 12 && s.height <= 36);
});

test("fill and wrap packings center the goods on a bed of fill, and survive the drop simulation's checks", () => {
  const r = packOption(order("Coffee lover"), "fill");
  assert.ok(r.fillFloor > 0);
  for (const p of r.placed) assert.ok(p.z >= r.fillFloor - 1e-9);
  // The carton floor (the provable lower bound) is still a carton.
  assert.ok(r.floor && r.floor.name);
  const d = dropInput(r);
  const out = runDropTest(CANNON, d.carton, d.placed, { ...d.opts, fps: 1 });
  assert.equal(out.items.length, r.placed.length);
  assert.ok(out.items.every((i) => Number.isFinite(i.peakG)));
});

test("the decision picks the option with the lowest expected total cost", () => {
  const d = decide(order("Wine and glasses"), formula);
  assert.equal(d.options.length, 4);
  for (const o of d.options) assert.ok(d.best.total <= o.total + 1e-9);
  // Bare wine glasses are a bad bet: the decision protects them.
  assert.notEqual(d.best.option, "bare");
  // Sturdy goods aren't worth wrapping.
  assert.ok(["bare", "fill"].includes(decide(order("Running gear"), formula).best.option));
});

test("must-comply mode only picks options within the EU limit when one exists", () => {
  for (const o of ORDERS) {
    const d = decide(o.lines, formula, { comply: true });
    if (!d.best) continue;
    if (d.options.some((x) => x.compliant)) assert.ok(d.best.compliant, o.name);
  }
});

test("the shipped model's features match the browser's feature list", { skip: !model && "no trained model yet" }, () => {
  assert.deepEqual(model.features, FEATURES);
  assert.equal(model.mean.length, FEATURES.length);
});

test("browser inference matches PyTorch on held-out rows", { skip: !(model && existsSync(parityPath)) && "no parity fixtures" }, () => {
  const fx = JSON.parse(readFileSync(parityPath, "utf8"));
  const predict = createRiskModel(model);
  const out = predict(fx.x);
  out.forEach((o, i) => {
    assert.ok(Math.abs(o.mu - fx.mu[i]) < 1e-4, `mu ${o.mu} vs ${fx.mu[i]}`);
    assert.ok(Math.abs(o.sigma - fx.sigma[i]) < 1e-4, `sigma ${o.sigma} vs ${fx.sigma[i]}`);
  });
});

test("with the trained model, decisions are sensible on the sample orders", { skip: !model && "no trained model yet" }, () => {
  const predict = createRiskModel(model);
  const wine = decide(order("Wine and glasses"), predict);
  assert.notEqual(wine.best.option, "bare");
  const bare = wine.options.find((o) => o.option === "bare");
  assert.ok(bare.risk.pAny > 0.5, `bare wine risk ${bare.risk.pAny}`);
  const best = decide(order("Running gear"), predict).best;
  assert.ok(best.risk.pAny < 0.2);
});
