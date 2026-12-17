// Prices every training packing, for judging the model by the decisions it leads to.
// Writes training/data/costs.csv.gz (one row per order and option) and values.csv.gz
// (one row per item: its retail value). Packing is deterministic, so this matches simulate.js.
//
//   node scripts/costs.js [orders=5000] [seed=11]
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { packOption, OPTION_ORDER } from "../docs/protection.js";
import { costOf } from "../docs/decide.js";
import { trainingOrders } from "./training-orders.js";

const [n = 5000, seed = 11] = process.argv.slice(2);
const costs = ["order,option,carton,fixed_cost,reship_cost,empty_share"], values = ["order,option,item,value"];
for (const o of trainingOrders(+n, +seed)) {
  const packs = OPTION_ORDER.map((opt) => [opt, packOption(o.lines, opt, "search", undefined, { iterations: 150 })]);
  if (packs.some(([, r]) => !r.carton)) continue;
  for (const [opt, r] of packs) {
    const c = costOf(r);
    costs.push([o.id, opt, `"${r.carton.name}"`, c.total.toFixed(4), c.reship.toFixed(4), (1 - r.stats.fill).toFixed(5)].join(","));
    r.placed.forEach((p, j) => values.push([o.id, opt, j, o.lines[p.line].value ?? 20].join(",")));
  }
}
writeFileSync("training/data/costs.csv.gz", gzipSync(costs.join("\n") + "\n", { level: 9 }));
writeFileSync("training/data/values.csv.gz", gzipSync(values.join("\n") + "\n", { level: 9 }));
console.log(`${costs.length - 1} packings priced`);
