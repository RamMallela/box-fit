// Runs drop tests off the main thread. The physics engine loads from a CDN on first use.
// Message: { id, runs: [{ key, carton, placed, opts }] }. Reply: { id, results: { [key]: result } } or { id, error }.
import * as CANNON from "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js";
import { runDropTest } from "./droptest.js?v=3.2.1";

self.onmessage = ({ data }) => {
  const { id, runs } = data;
  try {
    const results = {};
    for (const r of runs) results[r.key] = runDropTest(CANNON, r.carton, r.placed, r.opts || {});
    self.postMessage({ id, results });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
