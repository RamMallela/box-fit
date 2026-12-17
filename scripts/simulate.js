// Generates the training data for the damage-risk model by simulation.
//
// For each generated order: pack it four ways (bare, fill only, wrap and fill, full protection),
// put each packing through a randomized handling sequence in the physics drop test, and write
// one row per item: its features (docs/features.js) and the peak shock it took.
//
//   node scripts/simulate.js [orders=5000] [seed=11] [out=training/data/drops.csv.gz]
//
// Runs on every CPU core with worker threads: about 25 minutes on two cores.

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { createWriteStream, mkdirSync } from "node:fs";
import { createGzip } from "node:zlib";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import * as CANNON from "cannon-es";
import { rng } from "../docs/packer.js";
import { packOption, dropInput, OPTION_ORDER } from "../docs/protection.js";
import { trainingOrders } from "./training-orders.js";
import { runDropTest, randomSequence } from "../docs/droptest.js";
import { FEATURES, itemFeatures } from "../docs/features.js";

const [nOrders = 5000, seed = 11, out = "training/data/drops.csv.gz"] = process.argv.slice(2);

function simulateOrder(order, k) {
  const rows = [];
  for (const option of OPTION_ORDER) {
    const r = packOption(order.lines, option, "search", undefined, { iterations: 150 });
    if (!r.carton) return rows; // split orders are out of scope for the model
    const input = dropInput(r);
    const random = rng(order.id * 131 + OPTION_ORDER.indexOf(option) * 17 + k);
    const res = runDropTest(CANNON, input.carton, input.placed, { ...input.opts, sequence: randomSequence(random), fps: 1 });
    const feats = itemFeatures(r, order.lines);
    res.items.forEach((it, j) => {
      const rating = feats[j][0];
      rows.push([order.id, option, j, ...Array.from(feats[j], (v) => +v.toFixed(5)), +Math.log(Math.max(1, it.peakG)).toFixed(5), it.peakG > Math.exp(rating) ? 1 : 0].join(","));
    });
  }
  return rows;
}

if (isMainThread) {
  const t0 = Date.now();
  const orders = trainingOrders(+nOrders, +seed);
  mkdirSync(dirname(out), { recursive: true });
  const file = createGzip({ level: 9 });
  file.pipe(createWriteStream(out));
  file.write(["order", "option", "item", ...FEATURES, "log_peak_g", "damaged"].join(",") + "\n");
  const n = Math.max(1, cpus().length);
  let done = 0, rows = 0, finished = 0;
  for (let w = 0; w < n; w++) {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { orders: orders.filter((_, i) => i % n === w), k: +seed } });
    worker.on("message", (m) => {
      file.write(m.join("\n") + (m.length ? "\n" : ""));
      rows += m.length;
      if (++done % 100 === 0) console.log(`${done}/${orders.length} orders, ${rows} item rows, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    });
    worker.on("exit", () => { if (++finished === n) file.end(() => console.log(`Done: ${rows} rows from ${done} orders in ${((Date.now() - t0) / 60000).toFixed(1)} min -> ${out}`)); });
    worker.on("error", (e) => { console.error(e); process.exitCode = 1; });
  }
} else {
  for (const order of workerData.orders) parentPort.postMessage(simulateOrder(order, workerData.k));
}
