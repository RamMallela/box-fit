// Runs the carton lab off the main thread so the page stays responsive.
import { generateOrders, costMatrix, reprice, analyze } from "./lab.js?v=3.3.0";

let M = null, orders = null;

self.onmessage = ({ data }) => {
  if (data.type === "run") {
    const t0 = performance.now();
    orders = generateOrders(data.n, data.seed);
    M = costMatrix(orders, undefined, { prices: data.prices, comply: data.comply, onProgress: (p) => self.postMessage({ type: "progress", p }) });
    const packMs = performance.now() - t0;
    const result = analyze(M, orders);
    self.postMessage({ type: "done", result, packs: M.packs, packMs, totalMs: performance.now() - t0 });
  } else if (data.type === "reprice" && M) {
    const t0 = performance.now();
    M = reprice(M, data.prices, { comply: data.comply });
    self.postMessage({ type: "done", result: analyze(M, orders), packs: M.packs, packMs: 0, totalMs: performance.now() - t0, repriced: true });
  }
};
