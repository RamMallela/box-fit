import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { BIN, ITEMS, FEATURES, CONVEYOR, MIN_SUPPORT, HEURISTICS, candidates, place, newState, run, sequence, utilization, createPolicy } from "../docs/robot.js";

const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);
const policyPath = new URL("../docs/model/robot-policy.json", import.meta.url);

test("items keep their resting orientation and fit the grid", () => {
  assert.equal(ITEMS.length, 43);
  for (const it of ITEMS) {
    for (const v of [it.a, it.b, it.h]) assert.ok(Number.isInteger(v) && v >= 1);
    assert.ok(it.a >= it.b, it.name);
    assert.ok(it.a <= BIN.l && it.b <= BIN.w && it.h <= BIN.h, `${it.name} is bigger than the carton`);
  }
  // Lying flat means the smallest side is the height, unless the item must stay upright.
  const paperback = ITEMS.find((i) => i.name === "Paperback");
  assert.equal(paperback.h, 1);
  const bottle = ITEMS.find((i) => i.name === "Water bottle (boxed)");
  assert.equal(bottle.h, 10);
});

test("conveyors are repeatable from their seed", () => {
  assert.deepEqual(sequence(7).map((i) => i.id), sequence(7).map((i) => i.id));
  assert.notDeepEqual(sequence(7).map((i) => i.id), sequence(8).map((i) => i.id));
  assert.equal(sequence(7).length, CONVEYOR);
});

test("every candidate obeys the rules: inside the carton, 75% supported, nothing on a fragile item", () => {
  for (const seed of [1, 2, 3]) {
    const items = sequence(seed);
    const s = newState();
    for (let t = 0; t < items.length; t++) {
      const cands = candidates(s, items[t], items[t + 1]);
      for (const c of cands) {
        assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.l <= BIN.l && c.y + c.w <= BIN.w && c.z + c.h <= BIN.h);
        let support = 0, max = 0;
        for (let i = c.x; i < c.x + c.l; i++) for (let j = c.y; j < c.y + c.w; j++) {
          const h = s.height[i * BIN.w + j];
          max = Math.max(max, h);
          if (h === c.z) {
            support++;
            if (c.z > 0) assert.equal(s.fragileTop[i * BIN.w + j], 0, "rests on a fragile item");
          }
        }
        assert.equal(max, c.z, "the item must rest on the highest point under it");
        assert.ok(support >= MIN_SUPPORT * c.l * c.w);
        assert.equal(c.f.length, FEATURES.length);
        assert.ok(c.f.every(Number.isFinite));
        // Only in-plane turns: the height never changes.
        assert.equal(c.h, items[t].h);
      }
      if (cands.length) place(s, items[t], cands[HEURISTICS.bestfit.pick(cands)]);
    }
  }
});

test("placing an item raises the heightmap and counts its volume", () => {
  const s = newState();
  const it = ITEMS.find((i) => i.name === "Board game");
  const [c] = candidates(s, it);
  place(s, it, c);
  assert.equal(s.height[c.x * BIN.w + c.y], c.h);
  assert.equal(utilization(s), (c.l * c.w * c.h) / (BIN.l * BIN.w * BIN.h));
});

test("items with no legal spot are diverted, and the conveyor keeps going", () => {
  const r = run(HEURISTICS.lowest, sequence(11));
  assert.equal(r.steps.length, CONVEYOR);
  assert.equal(r.count + r.diverted, CONVEYOR);
  assert.ok(r.diverted > 0, "a 1.4-carton conveyor can't all fit");
});

test("JavaScript and the Python training environment agree exactly", () => {
  const cases = JSON.parse(readFileSync(fixture("robot-parity.json"), "utf8"));
  for (const cs of cases) {
    const items = cs.items.map((i) => ITEMS[i]);
    for (const k of ["lowest", "bestfit"]) assert.ok(Math.abs(run(HEURISTICS[k], items).utilization - cs.util[k]) < 1e-12, k);
    const s = newState();
    for (let t = 0; t < items.length; t++) {
      const c = candidates(s, items[t], items[t + 1] ?? null);
      const probe = cs.probes.find((p) => p.t === t);
      if (probe) {
        assert.equal(c.length, probe.n, `candidate count at step ${t}`);
        const step = Math.max(1, Math.floor(c.length / 12));
        c.filter((_, i) => i % step === 0).forEach((x, i) => {
          assert.deepEqual([x.x, x.y, x.z, x.rot], [probe.pos[i][0], probe.pos[i][1], probe.pos[i][2], probe.pos[i][5]]);
          x.f.forEach((v, j) => assert.ok(Math.abs(v - probe.f[i][j]) < 1e-8, `${FEATURES[j]} at step ${t}`));
        });
      }
      if (c.length) place(s, items[t], c[HEURISTICS.bestfit.pick(c)]);
    }
  }
});

test("best fit beats lowest first, and both beat random placement", () => {
  let bf = 0, lo = 0, rnd = 0;
  let seed = 9;
  const random = { pick: (c) => (seed = (seed * 16807) % 2147483647) % c.length };
  for (let k = 1; k <= 30; k++) {
    const items = sequence(1000 + k);
    bf += run(HEURISTICS.bestfit, items).utilization;
    lo += run(HEURISTICS.lowest, items).utilization;
    rnd += run(random, items).utilization;
  }
  assert.ok(bf > lo && lo > rnd, `${bf / 30} / ${lo / 30} / ${rnd / 30}`);
});

const policy = existsSync(policyPath) ? JSON.parse(readFileSync(policyPath, "utf8")) : null;

test("the learned policy replays exactly as in Python", { skip: !(policy && existsSync(fixture("robot-policy-parity.json"))) && "no trained policy yet" }, () => {
  const p = createPolicy(policy);
  for (const cs of JSON.parse(readFileSync(fixture("robot-policy-parity.json"), "utf8"))) {
    const r = run(p, cs.items.map((i) => ITEMS[i]));
    assert.ok(Math.abs(r.utilization - cs.fill) < 1e-12, `${r.utilization} vs ${cs.fill}`);
    assert.deepEqual(r.state.placed.map((x) => [x.id, x.x, x.y, x.z, x.l, x.w, x.h]), cs.placed);
  }
});

test("the learned policy beats best fit on conveyors it never trained on", { skip: !policy && "no trained policy yet" }, () => {
  const p = createPolicy(policy);
  let learned = 0, bf = 0;
  for (let k = 1; k <= 60; k++) {
    const items = sequence(50000 + k); // JavaScript's generator: different conveyors from training's
    learned += run(p, items).utilization;
    bf += run(HEURISTICS.bestfit, items).utilization;
  }
  assert.ok(learned > bf, `learned ${(learned / 60).toFixed(4)} vs best fit ${(bf / 60).toFixed(4)}`);
});
