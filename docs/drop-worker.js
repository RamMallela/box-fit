// Runs drop tests off the main thread. The physics engine loads from a CDN on first use.
// Message: { id, runs: [{ key, carton, placed, opts, seed? }] }. Reply: { id, results: { [key]: result } } or { id, error }.
import * as CANNON from "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js";
import { runDropTest, randomSequence } from "./droptest.js?v=3.3.0";
import { rng } from "./packer.js?v=3.3.0";

self.onmessage = ({ data }) => {
  const { id, runs } = data;
  try {
    const results = {};
    for (const r of runs) {
      // A seed asks for randomized handling, the way the model's training data was made.
      const opts = r.seed != null ? { ...r.opts, sequence: randomSequence(rng(r.seed)) } : r.opts || {};
      const out = runDropTest(CANNON, r.carton, r.placed, opts);
      results[r.key] = r.seed != null ? { survived: out.survived, damaged: out.damaged } : out;
    }
    self.postMessage({ id, results });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
