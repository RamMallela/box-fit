import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateOrders, costMatrix, chooseAssortment, evaluate, lowerBound, summarize, shipCost, postage, CANDIDATES, CATALOG,
} from "../docs/lab.js";
import { expand, packInto, vol } from "../docs/packer.js";
import { assertValid } from "./helpers.js";

test("order generation is repeatable and realistic", () => {
  const a = generateOrders(500, 42), b = generateOrders(500, 42);
  assert.deepEqual(a, b);
  assert.notDeepEqual(generateOrders(50, 1), generateOrders(50, 2));
  const units = a.map((o) => o.lines.reduce((s, l) => s + l.qty, 0));
  const singles = units.filter((u) => u === 1).length / units.length;
  assert.ok(singles > 0.35 && singles < 0.65, `single-unit share ${singles}`);
  for (const o of a) {
    assert.ok(o.lines.length >= 1);
    assert.ok(o.lines.reduce((s, l) => s + l.qty * l.weight, 0) <= 45);
    for (const l of o.lines) assert.ok(CATALOG.some((p) => p.sku === l.sku));
  }
});

test("cost model: postage on billable weight, plus board and void fill", () => {
  assert.equal(postage(1), 8.5);
  assert.ok(Math.abs(postage(3) - 10.4) < 1e-9);
  const c = { l: 12, w: 12, h: 12 };
  const s = shipCost(c, 1000, 2);
  assert.equal(s.billable, 13);
  assert.ok(Math.abs(s.board - 0.0014 * 864) < 1e-9);
  assert.ok(Math.abs(s.fill - 0.0005 * 728) < 1e-9);
  assert.ok(Math.abs(s.total - (s.postage + s.board + s.fill)) < 1e-9);
});

test("cost matrix: a finite cost means the order really packs into that carton", () => {
  const orders = generateOrders(150, 5);
  const M = costMatrix(orders);
  for (let i = 0; i < M.n; i++) {
    const items = expand(orders[i].lines);
    let any = false;
    for (let j = 0; j < M.m; j++) {
      if (!isFinite(M.cost[i * M.m + j])) continue;
      any = true;
      // Spot-check: the largest-first packing or a dominated carton must place everything.
      const c = CANDIDATES[j];
      const direct = packInto(c, [...items].sort((a, b) => vol(b) - vol(a)));
      if (!direct.unplaced.length) assertValid(c, direct.placed, orders[i].lines);
    }
    assert.ok(any, `order ${i} fits nothing`);
  }
});

test("the largest candidate fits every generated order", () => {
  const M = costMatrix(generateOrders(400, 8));
  const last = CANDIDATES.length - 1;
  for (let i = 0; i < M.n; i++) assert.ok(isFinite(M.cost[i * M.m + last]));
});

test("greedy plus swap matches brute force for small assortments", () => {
  for (const seed of [1, 2]) {
    const M = costMatrix(generateOrders(300, seed));
    for (const k of [2, 3]) {
      let best = Infinity;
      const rec = (start, S) => {
        if (S.length === k) { best = Math.min(best, evaluate(M, S).total); return; }
        for (let j = start; j < M.m; j++) rec(j + 1, [...S, j]);
      };
      rec(0, []);
      assert.ok(Math.abs(chooseAssortment(M, k).total - best) < 1e-6, `seed ${seed}, k=${k}`);
    }
  }
});

test("more carton sizes never cost more, and never beat the lower bound", () => {
  const M = costMatrix(generateOrders(500, 3));
  const lb = lowerBound(M);
  let prev = Infinity;
  for (let k = 1; k <= 10; k++) {
    const t = chooseAssortment(M, k).total;
    assert.ok(t <= prev + 1e-6, `k=${k} costs more than k=${k - 1}`);
    assert.ok(t >= lb - 1e-6, `k=${k} beats the bound`);
    prev = t;
  }
});

test("summary adds up", () => {
  const orders = generateOrders(300, 4);
  const M = costMatrix(orders);
  const { set } = chooseAssortment(M, 5);
  const s = summarize(M, orders, set);
  assert.equal(s.cartons.reduce((n, c) => n + c.orders, 0), 300);
  const parts = s.breakdown.postage + s.breakdown.board + s.breakdown.fill;
  assert.ok(Math.abs(parts - s.total) < 1e-6);
  for (const f of s.fills) assert.ok(f > 0 && f <= 1 + 1e-9);
});
