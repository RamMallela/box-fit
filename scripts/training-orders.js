// The orders the damage-risk model is trained on. Shared by simulate.js and costs.js.
import { generateOrders, CATALOG } from "../docs/lab.js";
import { rng } from "../docs/packer.js";
import { CLASS_ORDER, classOf } from "../docs/protection.js";

/**
 * Orders for training: the catalog's realistic mix, plus orders built around breakables (rare in
 * the popularity mix but the ones that matter), and with fragility relabeled on a quarter of
 * lines so every class shows up in every kind of packing.
 */
export function trainingOrders(n, seed) {
  const random = rng(seed * 7 + 3);
  const base = generateOrders(n, seed);
  const breakables = CATALOG.filter((p) => classOf(p) !== "sturdy");
  return base.map((o, i) => {
    let lines = o.lines.map((l) => ({ ...l }));
    if (random() < 0.35) {
      const p = breakables[Math.floor(random() * breakables.length)];
      lines.push({ ...p, qty: 1 + (random() < 0.3 ? 1 : 0) });
    }
    for (const l of lines) {
      if (random() < 0.25) {
        const cls = CLASS_ORDER[Math.floor(random() * 3)];
        l.fragility = cls;
        l.fragile = cls === "fragile";
      }
    }
    return { id: i + 1, lines };
  });
}

