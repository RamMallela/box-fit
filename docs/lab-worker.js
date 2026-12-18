// Runs the carton lab off the main thread so the page stays responsive.
import { generateOrders, costMatrix, reprice, analyze } from "./lab.js?v=3.5.0";

let M = null, orders = null;

self.onmessage = ({ data }) => {
  if (data.type === "run") {
    const t0 = performance.now();
    orders = data.orders ?? generateOrders(data.n, data.seed);
    M = costMatrix(orders, undefined, { prices: data.prices, comply: data.comply, onProgress: (p) => self.postMessage({ type: "progress", p }) });
    // An uploaded order that no candidate holds (its items fit one by one, but not together) is left out.
    const fits = orders.map((_, i) => { for (let j = 0; j < M.m; j++) if (M.fit[i * M.m + j]) return true; return false; });
    if (fits.some((f) => !f)) {
      orders = orders.filter((_, i) => fits[i]);
      M = costMatrix(orders, undefined, { prices: data.prices, comply: data.comply });
    }
    const packMs = performance.now() - t0;
    const result = analyze(M, orders);
    self.postMessage({ type: "done", result, packs: M.packs, packMs, totalMs: performance.now() - t0, used: orders.length, dropped: (data.orders?.length ?? orders.length) - orders.length });
  } else if (data.type === "reprice" && M) {
    const t0 = performance.now();
    M = reprice(M, data.prices, { comply: data.comply });
    self.postMessage({ type: "done", result: analyze(M, orders), packs: M.packs, packMs: 0, totalMs: performance.now() - t0, repriced: true });
  }
};
