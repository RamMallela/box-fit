import assert from "node:assert/strict";
import { MIN_SUPPORT, CRUSH_RATIO, MAX_WEIGHT } from "../docs/packer.js";

const EPS = 1e-6;

/** Checks every physical rule on a finished packing. */
export function assertValid(carton, placed, lines) {
  const weight = placed.reduce((s, p) => s + p.weight, 0);
  assert.ok(weight <= MAX_WEIGHT + EPS, `${carton.name} holds ${weight} lb`);
  for (const [i, a] of placed.entries()) {
    const line = lines[a.line];
    assert.ok(a.x >= -EPS && a.y >= -EPS && a.z >= -EPS, `${a.name} starts outside the carton`);
    assert.ok(a.x + a.l <= carton.l + EPS && a.y + a.w <= carton.w + EPS && a.z + a.h <= carton.h + EPS,
      `${a.name} sticks out of ${carton.name}`);
    assert.deepEqual([a.l, a.w, a.h].sort((p, q) => p - q), [line.l, line.w, line.h].sort((p, q) => p - q), `${a.name} changed size`);
    if (line.upright) assert.equal(a.h, line.h, `${a.name} was tipped over`);
    for (const b of placed.slice(i + 1)) {
      const apart = a.x + a.l <= b.x + EPS || b.x + b.l <= a.x + EPS ||
                    a.y + a.w <= b.y + EPS || b.y + b.w <= a.y + EPS ||
                    a.z + a.h <= b.z + EPS || b.z + b.h <= a.z + EPS;
      assert.ok(apart, `${a.name} overlaps ${b.name}`);
    }
    if (a.z > EPS) {
      let area = 0;
      for (const p of placed) {
        if (Math.abs(p.z + p.h - a.z) > EPS) continue;
        const dx = Math.min(a.x + a.l, p.x + p.l) - Math.max(a.x, p.x);
        const dy = Math.min(a.y + a.w, p.y + p.w) - Math.max(a.y, p.y);
        if (dx <= EPS || dy <= EPS) continue;
        area += dx * dy;
        assert.ok(!p.fragile, `${a.name} sits on fragile ${p.name}`);
        assert.ok(p.weight >= CRUSH_RATIO * a.weight - EPS, `${a.name} (${a.weight} lb) crushes ${p.name} (${p.weight} lb)`);
      }
      assert.ok(area / (a.l * a.w) >= MIN_SUPPORT - EPS, `${a.name} is floating`);
    }
  }
}

