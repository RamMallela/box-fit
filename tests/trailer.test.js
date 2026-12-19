import { test } from "node:test";
import assert from "node:assert/strict";
import { TRAILER, LIMITS, SLIDER, ROWS, MANIFESTS, axleLoads, check, planLoad, canStack, readManifest, manifestCSV, makeRig, limitsAt, bridgeW, TRAILERS } from "../docs/trailer.js";
import { parseCSV, readTable, toCSV } from "../docs/csv.js";
import { readOrders, ordersCSV, generateOrders } from "../docs/lab.js";

const allPallets = (p) => p.rows.flatMap((r) => [r.left, r.right].filter(Boolean)).flatMap((u) => u.pallets);

test("axle loads add up to the gross, and the empty rig weighs what a tractor and van weigh", () => {
  const empty = axleLoads([], 480);
  assert.ok(Math.abs(empty.steer + empty.drives + empty.trailer - empty.gross) < 1e-6);
  assert.ok(empty.gross > 30000 && empty.gross < 36000, `${empty.gross}`);
  const loaded = axleLoads([{ weight: 20000, x: 300 }, { weight: 10000, x: 500 }], 480);
  assert.ok(Math.abs(loaded.gross - empty.gross - 30000) < 1e-6);
});

test("sliding the tandems back moves weight from the trailer to the tractor's drives", () => {
  const load = [{ weight: 40000, x: 320 }];
  const fwd = axleLoads(load, SLIDER.min), back = axleLoads(load, SLIDER.max);
  assert.ok(back.trailer < fwd.trailer);
  assert.ok(back.drives > fwd.drives);
});

test("weight at the nose loads the tractor; weight near the doors loads the trailer tandem", () => {
  const nose = axleLoads([{ weight: 10000, x: 40 }], 480), doors = axleLoads([{ weight: 10000, x: 600 }], 480);
  assert.ok(nose.drives > doors.drives && nose.trailer < doors.trailer);
});

test("stacking rules: stackable bottom, fits under the roof, lighter on top", () => {
  const b = { stackable: true, height: 50, weight: 1500 };
  assert.ok(canStack(b, { height: 50, weight: 1000 }));
  assert.ok(!canStack(b, { height: 60, weight: 1000 }), "too tall together");
  assert.ok(!canStack(b, { height: 40, weight: 1600 }), "top heavier than bottom");
  assert.ok(!canStack({ ...b, stackable: false }, { height: 40, weight: 100 }));
});

for (const m of MANIFESTS) {
  test(`${m.name}: every pallet is loaded once, stops are in reverse delivery order, stacks are safe`, () => {
    for (const strategy of ["optimized", "listed"]) {
      const p = planLoad(m.pallets, strategy);
      assert.ok(p.fits);
      const ids = allPallets(p).map((x) => x.id).sort();
      assert.deepEqual(ids, m.pallets.map((x) => x.id).sort());
      assert.ok(p.rows.length <= ROWS);
      // Nose to doors, stop numbers never increase: the first stop is at the doors.
      for (let i = 1; i < p.rows.length; i++) assert.ok(p.rows[i].stop <= p.rows[i - 1].stop);
      for (const r of p.rows) {
        assert.ok(r.x - 20 >= -1e-9 && r.x + 20 <= TRAILER.length + 1e-9, "inside the trailer");
        for (const u of [r.left, r.right].filter(Boolean)) {
          assert.ok(u.pallets.every((x) => x.stop === r.stop), "a row holds one stop's freight");
          if (u.pallets.length === 2) assert.ok(canStack(u.pallets[0], u.pallets[1]));
          assert.ok(u.pallets.length <= 2);
        }
      }
      // Rows don't overlap.
      for (let i = 1; i < p.rows.length; i++) assert.ok(p.rows[i].x - p.rows[i - 1].x >= 40 - 1e-9);
    }
  });

  test(`${m.name}: the optimized plan is legal on every leg, and never worse than as listed`, () => {
    const o = planLoad(m.pallets, "optimized"), l = planLoad(m.pallets, "listed");
    assert.ok(o.ok, `over by ${o.overTotal} lb`);
    assert.ok(o.overTotal <= l.overTotal + 1e-6);
    assert.ok(o.legs.every((leg) => ["steer", "drives", "trailer", "gross"].every((k) => leg.loads[k] <= LIMITS[k] + 0.5)));
    // Balanced side to side within a few percent of the payload.
    const total = m.pallets.reduce((s, x) => s + x.weight, 0);
    assert.ok(o.lateral.imbalance <= 0.03 * total, `${o.lateral.imbalance} lb`);
  });
}

test("the samples show real problems when loaded as listed", () => {
  const overs = MANIFESTS.map((m) => planLoad(m.pallets, "listed").ok);
  assert.ok(overs.filter((ok) => !ok).length >= 2);
});

test("a later leg can be the critical one: weight comes off at the doors first", () => {
  const p = planLoad(MANIFESTS[0].pallets, "optimized");
  assert.equal(p.legs.length, 4);
  assert.ok(p.legs[1].loads.drives > p.legs[0].loads.drives, "drives get heavier after the first delivery");
});

test("the California rule keeps the tandems within 40 ft of the kingpin", () => {
  for (const m of MANIFESTS) assert.ok(planLoad(m.pallets, "optimized", { california: true }).rear <= 480);
});

test("too many pallets to fit is reported, not forced", () => {
  const pallets = Array.from({ length: 40 }, (_, i) => ({ id: `P${i}`, stop: 1, weight: 500, height: 70, stackable: false, desc: "Tall" }));
  const p = planLoad(pallets, "optimized");
  assert.equal(p.fits, false);
  assert.equal(p.reason, "too-many");
});

test("CSV: quotes, commas, line breaks and a byte-order mark", () => {
  const rows = parseCSV('\uFEFFa,b,c\r\n1,"two, 2","say ""hi"""\n3,"multi\nline",x\n\n');
  assert.deepEqual(rows, [["a", "b", "c"], ["1", "two, 2", 'say "hi"'], ["3", "multi\nline", "x"]]);
  assert.deepEqual(parseCSV(toCSV([["x", 'q"t', "a,b"]])), [["x", 'q"t', "a,b"]]);
  assert.equal(readTable("Order ID,Weight LB\n7,2\n").records[0].order_id, "7");
});

test("manifest CSV round-trips, and bad rows are reported by line", () => {
  const { pallets, errors } = readManifest(manifestCSV(MANIFESTS[0].pallets));
  assert.deepEqual(errors, []);
  assert.equal(pallets.length, MANIFESTS[0].pallets.length);
  const bad = readManifest("stop,pallet_id,weight_lb,height_in\n1,A,1200,50\n2,B,-5,50\n3,C,900,200\n");
  assert.equal(bad.pallets.length, 1);
  assert.equal(bad.errors.length, 2);
  assert.match(bad.errors[0], /^Line 3:/);
  assert.match(readManifest("weight,height\n1,2\n").errors[0], /stop/);
});

test("manifest stops are renumbered in delivery order", () => {
  const { pallets } = readManifest("stop,weight_lb,height_in\n7,1000,50\n3,1000,50\n7,900,50\n");
  assert.deepEqual(pallets.map((p) => p.stop), [2, 1, 2]);
});

test("order history CSV round-trips and leaves out what can't ship", () => {
  const orders = generateOrders(30, 4);
  const back = readOrders(ordersCSV(orders));
  assert.deepEqual(back.errors, []);
  assert.equal(back.orders.length, 30);
  assert.equal(back.orders[0].lines.length, orders[0].lines.length);
  const r = readOrders("order_id,length_in,width_in,height_in,weight_lb,quantity\nA,10,8,4,2,2\nB,80,36,30,20,1\nC,x,1,1,1,1\nA,5,5,5,1,1\n");
  assert.equal(r.orders.length, 1);
  assert.equal(r.orders[0].lines.length, 2);
  assert.equal(r.skipped, 1);
  assert.match(r.errors[0], /^Line 4:/);
});

/* ---------- Equipment and rules ---------- */

test("the default rig is the 53 ft van, sleeper with full tanks and US rules", () => {
  const rig = makeRig();
  const a = axleLoads([{ weight: 20000, x: 300 }], 480), b = axleLoads([{ weight: 20000, x: 300 }], 480, rig);
  for (const k of ["steer", "drives", "trailer", "gross"]) assert.ok(Math.abs(a[k] - b[k]) < 1e-9);
  assert.equal(rig.rows, 15);
  assert.deepEqual(rig.limits, LIMITS);
});

test("burning fuel takes weight off the steer and drive axles, not the trailer", () => {
  const full = axleLoads([], 480, makeRig({ fuel: 1 })), empty = axleLoads([], 480, makeRig({ fuel: 0 }));
  assert.ok(Math.abs(full.gross - empty.gross - 300 * 7.1) < 1e-6, "300 gallons of diesel");
  assert.ok(full.steer > empty.steer && full.drives > empty.drives);
  assert.ok(Math.abs(full.trailer - empty.trailer) < 1e-9);
});

test("Bridge Formula matches the FHWA's worked examples", () => {
  assert.equal(bridgeW(51, 5), 80000); // a 5-axle rig 51 ft from first to last axle
  assert.equal(bridgeW(35, 4), 65500); // two tandems 35 ft apart
  assert.equal(bridgeW(20, 3), 51000);
});

test("the Bridge Formula binds on short rigs: a day cab with a 48 ft trailer can't gross 80,000", () => {
  const rig = makeRig({ trailer: "van48", tractor: "daycab" });
  const L = limitsAt(rig, rig.trailer.slider.min);
  assert.ok(L.gross < 80000, `${L.gross}`);
  assert.ok(L.inner < 68000, "tandems under 36 ft apart lose the 34,000 + 34,000 exception");
  const long = limitsAt(makeRig(), 480);
  assert.equal(long.gross, 80000);
  assert.equal(long.inner, 68000);
  // Canada's limits don't use the formula.
  assert.equal(limitsAt(makeRig({ rules: "canada" }), 432).inner, undefined);
});

test("every trailer, tractor and rule set plans the samples legally, inside that trailer", () => {
  for (const trailer of Object.keys(TRAILERS)) for (const tractor of ["sleeper", "daycab"]) for (const rules of ["us", "ca", "canada"]) {
    const rig = makeRig({ trailer, tractor, rules });
    for (const m of MANIFESTS) {
      const p = planLoad(m.pallets, "optimized", { rig });
      assert.ok(p.fits && p.ok, `${trailer} ${tractor} ${rules} ${m.name}`);
      assert.ok(p.rows.length <= rig.rows && p.rear <= rig.slider.rearMax);
      for (const r of p.rows) assert.ok(r.x + 20 <= rig.trailer.length + 1e-9);
      for (const u of p.rows.flatMap((r) => [r.left, r.right]).filter(Boolean)) assert.ok(u.height <= rig.trailer.height);
    }
  }
});

test("your own limits: a lower gross is enforced, and a kingpin limit caps the slider", () => {
  const strict = makeRig({ rules: { steer: 12000, drives: 34000, trailer: 34000, gross: 70000, kpra: 456, bridge: false } });
  const p = planLoad(MANIFESTS[0].pallets, "optimized", { rig: strict });
  assert.ok(!p.ok, "40,550 lb of freight can't fit under a 70,000 lb gross");
  assert.ok(p.rear <= 456);
});

test("the reefer's lower roof: no stack taller than 104 in, and a too-tall pallet is reported", () => {
  const rig = makeRig({ trailer: "reefer53" });
  assert.equal(rig.trailer.height, 104);
  assert.ok(!canStack({ stackable: true, height: 54, weight: 900 }, { height: 52, weight: 800 }, rig.trailer.height));
  const p = planLoad([{ id: "A", stop: 1, weight: 900, height: 106, stackable: false, desc: "Tall" }], "optimized", { rig });
  assert.equal(p.reason, "too-tall");
  assert.match(readManifest("stop,weight_lb,height_in\n1,900,106\n", rig).errors[0], /104/);
});
