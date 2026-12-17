// Drop test: a physics simulation of a packed carton going through a parcel network.
//
// The carton is dropped flat, on an edge and on a corner, then rides a vibrating
// truck bed. Every item is a rigid body; each one's peak deceleration (in G) is
// compared with a fragility rating, the measure packaging engineers use: the
// shock an item can take before it breaks.
//
// Physics engine: cannon-es, passed in as CANNON so this module runs both in the
// browser (from a CDN) and in Node (from npm) for tests and dataset generation.
//
// Modeling choices, stated plainly:
//  - Corrugated board crushes on impact, so the carton-to-floor contact is soft.
//  - Peak G uses the textbook model for a cushioned impact: a = v * omega, where v is
//    the item's change in speed during the impact (measured by the simulation over a
//    10 ms window) and omega is the natural frequency of what cushions it. Bare board and
//    retail packaging are stiff (high omega); air pillows are soft (low omega). Raw
//    rigid-body accelerations are not used: they depend on the time step, not physics.
//  - Void fill also adds drag on item motion, so loose items travel less inside the
//    carton. Pillows are not simulated individually.
//  - Pillows need room to work: their effect scales with the carton's empty space and
//    reaches full strength at FILL_ROOM (40%) empty. A carton packed 90% full has
//    almost no room left for cushioning.
//  - Packings from protection.js carry each item's cushion thickness (its wrap, the lining and
//    part of the filled gap around it). Those items use a cushion-curve model (CUSHION_MODEL):
//    the shock depends on the item's mass, which face bears the impact, and whether the cushion
//    bottoms out. Filled space keeps items from moving; a lining is simulated as the inside wall.

const IN = 0.0254;       // meters per inch
const LB = 0.45359237;   // kilograms per pound
const G = 9.81;

/** Fragility ratings in G: the peak deceleration an item survives. */
export const FRAGILITY = { fragile: 40, delicate: 70, normal: 150 };

/** Cushion natural frequencies (rad/s): bare board and retail packaging vs. air pillows. */
export const CUSHION = { bare: 180, fill: 60 };
/**
 * Cushion-curve model, used for items that carry a cushion thickness (inches) from protection.js.
 * A cushion is a spring: stiffness k = E * A / t for bearing area A and thickness t, so an item of
 * mass m rides it at omega = sqrt(E A / (t m)). That gives the U-shaped curves packaging engineers
 * test for: a light item with a big face finds the cushion stiff (high G); a heavy item on a small
 * face compresses it further, and if that's past what the cushion can take (75% of its thickness)
 * it bottoms out and the shock climbs toward a rigid hit. Which face bears the load depends on how
 * the carton lands, so the same item takes different shocks in flat, edge and corner drops.
 * E is an illustrative effective modulus for low-density bubble and pillow cushioning.
 */
export const CUSHION_MODEL = { E: 3800, boardIn: 0.25, usable: 0.75, rigidOmega: 190, rebound: 1.4 };

/** Peak G for one impact: speed change dv (m/s) along local axes, on bearing areas A (m²), cushion t (in), mass m (kg). */
export function cushionShock(dvLocal, areas, tIn, m, k = CUSHION_MODEL) {
  const dv = Math.hypot(dvLocal[0], dvLocal[1], dvLocal[2]);
  if (dv <= 0) return 0;
  const area = (Math.abs(dvLocal[0]) * areas[0] + Math.abs(dvLocal[1]) * areas[1] + Math.abs(dvLocal[2]) * areas[2]) / dv;
  const t = Math.max(k.boardIn, tIn) * IN;
  const omega = Math.sqrt((k.E * area) / (t * m));
  const rigid = (dv * k.rigidOmega) / G;
  let g = (dv * omega) / G;
  const x = dv / k.rebound / omega, xmax = k.usable * t;
  if (x > xmax) g *= (x / xmax) ** 2; // bottoming out
  return Math.min(g, rigid);
}

/** Empty share of the carton at which void fill reaches full effect. */
export const FILL_ROOM = 0.4;

/** How much cushioning void fill can provide in a carton with this much empty space, 0 to 1. */
export const fillEffect = (emptyShare) => Math.max(0, Math.min(1, emptyShare / FILL_ROOM));

/**
 * A randomized handling sequence, for training data: drop heights spread around the standard ones
 * and a random turn before each drop, so any face, edge or corner can take the hit.
 */
export function randomSequence(random) {
  const u = (a, b) => a + (b - a) * random();
  const yaw = () => (Math.floor(random() * 4) * Math.PI) / 2 + u(-0.2, 0.2);
  return [
    { kind: "drop", label: "Flat drop", height: u(24, 36), tilt: "flat", yaw: yaw() },
    { kind: "drop", label: "Edge drop", height: u(18, 30), tilt: "edge", yaw: yaw() },
    { kind: "drop", label: "Corner drop", height: u(12, 24), tilt: "corner", yaw: yaw() },
    { kind: "vibrate", label: "Truck vibration", seconds: 2, hz: u(3, 7), amplitude: u(0.25, 0.5) },
  ];
}

export const SEQUENCE = [
  { kind: "drop", label: "Flat drop from 30 in", height: 30, tilt: "flat" },
  { kind: "drop", label: "Edge drop from 24 in", height: 24, tilt: "edge" },
  { kind: "drop", label: "Corner drop from 18 in", height: 18, tilt: "corner" },
  { kind: "vibrate", label: "Truck vibration", seconds: 2, hz: 5, amplitude: 0.4 },
];

/**
 * Runs the test. carton: { l, w, h } in inches. placed: packed items (x, y, z, l, w, h, weight, fragile),
 * optionally with their own cushion (omega) and fragility rating, as protection.js plans them.
 * protectedPack: items are wrapped and blocked in, so the space around them is fully filled.
 * floor: inches of fill under the goods, simulated as a raised floor inside the carton.
 * Returns per-item peak G and damage, plus recorded frames for playback.
 */
export function runDropTest(CANNON, carton, placed, { voidFill = false, protectedPack = false, floor: fillFloor = 0, sequence = SEQUENCE, fps = 60, dt = 1 / 480 } = {}) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -G, 0) });
  world.allowSleep = false;
  world.solver.iterations = 20;

  const mFloor = new CANNON.Material("floor");
  const mBoard = new CANNON.Material("board");
  const mItem = new CANNON.Material("item");
  // Board crushing against the floor spreads the impact over a few milliseconds.
  world.addContactMaterial(new CANNON.ContactMaterial(mFloor, mBoard, {
    friction: 0.5, restitution: 0.15,
  }));
  const itemVolume = placed.reduce((s, p) => s + p.l * p.w * p.h, 0);
  const emptyShare = 1 - itemVolume / (carton.l * carton.w * carton.h);
  const effect = protectedPack ? 1 : voidFill ? fillEffect(emptyShare) : 0;
  const itemContact = { friction: 0.4 + 0.2 * effect, restitution: 0.2 - 0.15 * effect };
  const omega = CUSHION.bare - (CUSHION.bare - CUSHION.fill) * effect;
  const damping = 0.01 + 0.84 * effect;
  world.addContactMaterial(new CANNON.ContactMaterial(mBoard, mItem, itemContact));
  world.addContactMaterial(new CANNON.ContactMaterial(mItem, mItem, itemContact));

  // Floor: a thick slab whose top is at y = 0. Kinematic, so it can shake during vibration.
  const floor = new CANNON.Body({ type: CANNON.Body.KINEMATIC, material: mFloor });
  floor.addShape(new CANNON.Box(new CANNON.Vec3(5, 0.25, 5)));
  floor.position.set(0, -0.25, 0);
  world.addBody(floor);

  // Carton: six board panels around the inside volume, centered on the body's origin.
  const L = carton.l * IN, W = carton.w * IN, H = carton.h * IN, t = 0.15 * IN;
  const area = 2 * (carton.l * carton.w + carton.l * carton.h + carton.w * carton.h);
  const box = new CANNON.Body({ mass: Math.max(0.15, area * 0.0012) * LB, material: mBoard });
  const panel = (hx, hy, hz, x, y, z) => box.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(x, y, z));
  panel(L / 2 + t, t / 2, W / 2 + t, 0, -H / 2 - t / 2, 0);
  panel(L / 2 + t, t / 2, W / 2 + t, 0, H / 2 + t / 2, 0);
  panel(t / 2, H / 2, W / 2, -L / 2 - t / 2, 0, 0);
  panel(t / 2, H / 2, W / 2, L / 2 + t / 2, 0, 0);
  panel(L / 2, H / 2, t / 2, 0, 0, -W / 2 - t / 2);
  panel(L / 2, H / 2, t / 2, 0, 0, W / 2 + t / 2);
  // A bed of void fill under the goods rides with the carton like a raised floor.
  if (fillFloor > 0) panel(L / 2, (fillFloor * IN) / 2, W / 2, 0, -H / 2 + (fillFloor * IN) / 2, 0);
  world.addBody(box);

  // Items, positioned inside the carton exactly as packed (packing z is up, y is depth).
  const shrink = 0.995; // tiny gap so touching faces don't start interpenetrated
  const items = placed.map((p) => {
    const b = new CANNON.Body({
      mass: Math.max(0.05, p.weight) * LB, material: mItem,
      linearDamping: damping, angularDamping: damping,
    });
    b.addShape(new CANNON.Box(new CANNON.Vec3((p.l / 2) * IN * shrink, (p.h / 2) * IN * shrink, (p.w / 2) * IN * shrink)));
    b.position.set((p.x + p.l / 2) * IN - L / 2, (p.z + p.h / 2) * IN - H / 2, (p.y + p.w / 2) * IN - W / 2);
    world.addBody(b);
    // Bearing areas (m²) of the faces normal to the carton's x (length), y (up) and z (width) axes.
    const areas = [p.h * p.w * IN * IN, p.l * p.w * IN * IN, p.l * p.h * IN * IN];
    return { body: b, p, omega: p.omega ?? omega, curve: p.cushion !== undefined, areas, mass: Math.max(0.05, p.weight) * LB, peak: 0, history: [], start: null };
  });

  // Keep the items' poses relative to the carton while the carton is lifted and turned.
  function placeCarton(pos, quat) {
    const inv = box.quaternion.inverse();
    for (const it of items) {
      const rel = inv.vmult(it.body.position.vsub(box.position));
      const relQ = inv.mult(it.body.quaternion);
      it.body.position.copy(quat.vmult(rel).vadd(pos));
      it.body.quaternion.copy(quat.mult(relQ));
      it.body.velocity.setZero();
      it.body.angularVelocity.setZero();
      it.history = [];
    }
    box.position.copy(pos);
    box.quaternion.copy(quat);
    box.velocity.setZero();
    box.angularVelocity.setZero();
  }

  // yaw: a turn about the vertical axis first, so a different edge or corner hits the floor.
  function tiltQuat(tilt, yaw = 0) {
    const q = new CANNON.Quaternion();
    if (tilt === "edge") q.setFromEuler(Math.PI / 4, 0, 0);
    else if (tilt === "corner") {
      const a = new CANNON.Quaternion(); a.setFromEuler(0, 0, Math.PI / 4);
      const b = new CANNON.Quaternion(); b.setFromEuler(Math.atan(1 / Math.SQRT2), 0, 0);
      q.copy(b.mult(a));
    }
    if (yaw) { const y = new CANNON.Quaternion(); y.setFromEuler(0, yaw, 0); return q.mult(y); }
    return q;
  }

  // Height of the carton's lowest outside corner below its center, for a given orientation.
  function lowestCorner(q) {
    let min = Infinity;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const v = q.vmult(new CANNON.Vec3(sx * (L / 2 + t), sy * (H / 2 + t), sz * (W / 2 + t)));
      min = Math.min(min, v.y);
    }
    return min;
  }

  const frames = [];
  const phases = [];
  let time = 0, nextFrame = 0;
  const windowSteps = Math.max(1, Math.round(0.01 / dt));
  const pose = (b) => [b.position.x / IN, b.position.y / IN, b.position.z / IN, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];

  function step(phaseIndex) {
    world.step(dt);
    time += dt;
    for (const it of items) {
      const v = it.body.velocity;
      it.history.push([v.x, v.y, v.z]);
      if (it.history.length > windowSteps) {
        const [ox, oy, oz] = it.history.shift();
        // Speed change over the window, minus what gravity alone accounts for.
        const dv = Math.max(0, Math.hypot(v.x - ox, v.y - oy, v.z - oz) - G * windowSteps * dt);
        let g;
        if (it.curve && dv > 0) {
          // Speed change in the carton's frame, scaled to the gravity-corrected magnitude.
          const raw = new CANNON.Vec3(v.x - ox, v.y - oy, v.z - oz);
          const local = box.quaternion.inverse().vmult(raw);
          const s = dv / Math.max(1e-9, raw.length());
          g = cushionShock([local.x * s, local.y * s, local.z * s], it.areas, it.p.cushion, it.mass);
        } else g = (dv * it.omega) / G;
        if (g > it.peak) { it.peak = g; it.peakPhase = phaseIndex; }
        it.phasePeak[phaseIndex] = Math.max(it.phasePeak[phaseIndex] || 0, g);
      }
    }
    if (time >= nextFrame) {
      frames.push({ t: time, phase: phaseIndex, c: pose(box), it: items.map((i) => pose(i.body)) });
      nextFrame += 1 / fps;
    }
  }
  for (const it of items) it.phasePeak = [];

  sequence.forEach((ph, k) => {
    const startT = time;
    if (ph.kind === "drop") {
      const q = tiltQuat(ph.tilt, ph.yaw || 0);
      placeCarton(new CANNON.Vec3(0, ph.height * IN - lowestCorner(q), 0), q);
      // Fall, impact, then settle: stop once everything is still, or after 1.6 s.
      const fall = Math.sqrt((2 * ph.height * IN) / G);
      let quiet = 0;
      for (let s = 0; time - startT < fall + 1.6; s++) {
        step(k);
        const moving = [box, ...items.map((i) => i.body)].some((b) => b.velocity.length() > 0.05 || b.angularVelocity.length() > 0.2);
        quiet = time - startT > fall + 0.3 && !moving ? quiet + dt : 0;
        if (quiet > 0.15) break;
      }
    } else {
      const q = new CANNON.Quaternion();
      placeCarton(new CANNON.Vec3(0, -lowestCorner(q) + 0.001, 0), q);
      const w = 2 * Math.PI * ph.hz, A = ph.amplitude * IN;
      for (let tt = 0; tt < ph.seconds; tt += dt) {
        floor.velocity.set(0, A * w * Math.cos(w * tt), 0);
        step(k);
      }
      floor.velocity.setZero();
    }
    phases.push({ label: ph.label, start: startT, end: time });
  });

  const result = items.map((it) => {
    const rating = it.p.rating ?? (it.p.fragile ? FRAGILITY.fragile : FRAGILITY.normal);
    return {
      uid: it.p.uid, line: it.p.line, name: it.p.name, fragile: !!it.p.fragile, cls: it.p.cls, wrap: it.p.wrap ?? 0, omega: it.omega,
      peakG: it.peak, rating, damaged: it.peak > rating, worstPhase: sequence[it.peakPhase]?.label,
      phasePeaks: it.phasePeak,
    };
  });
  return {
    items: result,
    damaged: result.filter((r) => r.damaged).length,
    survived: result.every((r) => !r.damaged),
    worstMargin: Math.max(...result.map((r) => r.peakG / r.rating)),
    phases, frames, fps, voidFill, protectedPack, emptyShare, cushioning: effect,
  };
}
