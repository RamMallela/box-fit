// Reproduces every number in the README.  Run: npm run benchmark
import { chooseCarton, vol } from "../docs/packer.js";
import { generateOrders, costMatrix, analyze, CANDIDATES } from "../docs/lab.js";

const money = (x) => `$${x.toFixed(2)}`;

// 1. Packing strategies on 1,000 generated orders.
{
  const orders = generateOrders(1000, 99);
  const totals = { search: 0, largest: 0, listed: 0 }, ms = { search: 0, largest: 0, listed: 0 };
  let searchBeatsLargest = 0, provenBest = 0, n = 0;
  for (const o of orders) {
    const r = {};
    for (const s of Object.keys(totals)) {
      const t = performance.now();
      r[s] = chooseCarton(o.lines, s);
      ms[s] += performance.now() - t;
    }
    if (!r.search.carton || !r.largest.carton || !r.listed.carton) continue;
    n++;
    for (const s of Object.keys(totals)) totals[s] += vol(r[s].carton);
    if (vol(r.search.carton) < vol(r.largest.carton)) searchBeatsLargest++;
    if (r.search.carton.name === r.search.floor.name) provenBest++;
  }
  console.log(`Packing ${n} generated orders into the 16 cartons on the Pack page`);
  for (const s of Object.keys(totals)) {
    console.log(`  ${s.padEnd(8)} average carton ${Math.round(totals[s] / n)} cu in, ${(ms[s] / orders.length).toFixed(2)} ms per order`);
  }
  console.log(`  search used a smaller carton than largest first in ${searchBeatsLargest} orders (${(100 * searchBeatsLargest / n).toFixed(1)}%)`);
  console.log(`  search's carton was provably the smallest possible in ${provenBest} orders (${(100 * provenBest / n).toFixed(1)}%)`);
}

// 2. The carton lab on 10,000 orders.
{
  const t = performance.now();
  const orders = generateOrders(10000, 2026);
  const M = costMatrix(orders);
  const r = analyze(M, orders);
  console.log(`\nCarton lab: 10,000 orders x ${CANDIDATES.length} sizes in ${((performance.now() - t) / 1000).toFixed(1)} s (${M.packs} packing runs)`);
  console.log(`  standard 14 sizes  ${money(r.standard.perOrder)} per order`);
  console.log(`  all 30 sizes       ${money(r.bound / r.n)} per order (floor)`);
  for (const d of r.byK) {
    const vs = ((d.perOrder / r.standard.perOrder - 1) * 100).toFixed(1);
    console.log(`  best ${String(d.k).padStart(2)} sizes      ${money(d.perOrder)}  (${vs > 0 ? "+" : ""}${vs}% vs standard 14)  ${d.set.map((j) => CANDIDATES[j].name).join(", ")}`);
  }
}
