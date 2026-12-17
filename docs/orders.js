// Sample orders. Sizes are typical retail package dimensions in inches; weights in pounds.
// Lines are listed in pick order (the order a picker collects them), which has nothing to do with size.
// value: retail value in dollars, used to price expected damage.
// upright: this side up (may spin, never tip).
// fragility: sturdy (default), delicate or fragile; it sets the protection each item gets. Fragile items also take no load on top.
export const ORDERS = [
  {
    name: "Coffee lover",
    lines: [
      { name: "Tea tin", l: 3.5, w: 3.5, h: 4.5, weight: 0.4, qty: 1, upright: true, value: 12 },
      { name: "Coffee beans, 12 oz", l: 7, w: 4, h: 2.5, weight: 0.8, qty: 2, value: 16 },
      { name: "Mug (boxed)", l: 4.5, w: 4.5, h: 4.75, weight: 1.1, qty: 2, upright: true, fragility: "delicate", value: 16 },
      { name: "French press (boxed)", l: 6.5, w: 4.5, h: 9, weight: 1.8, qty: 1, upright: true, fragile: true, fragility: "fragile", value: 35 },
    ],
  },
  {
    name: "Yoga gift",
    lines: [
      { name: "Resistance bands", l: 8, w: 6, h: 3, weight: 1.2, qty: 2, value: 20 },
      { name: "Yoga block", l: 9, w: 6, h: 4, weight: 0.8, qty: 1, value: 15 },
      { name: "Framed print", l: 10, w: 8, h: 1.5, weight: 1.4, qty: 1, fragile: true, fragility: "fragile", value: 45 },
    ],
  },
  {
    name: "Book club",
    lines: [
      { name: "Reading light", l: 5, w: 3, h: 2, weight: 0.3, qty: 1, fragility: "delicate", value: 18 },
      { name: "Paperback", l: 8, w: 5.25, h: 0.9, weight: 0.6, qty: 2, value: 12 },
      { name: "Hardcover", l: 9.5, w: 6.5, h: 1.25, weight: 1.6, qty: 3, value: 28 },
    ],
  },
  {
    name: "Desk setup",
    lines: [
      { name: "Desk lamp (boxed)", l: 10, w: 5, h: 4, weight: 1.6, qty: 1, upright: true, fragility: "delicate", value: 45 },
      { name: "USB-C cable", l: 6, w: 4, h: 1, weight: 0.2, qty: 3, value: 15 },
      { name: "Mouse (boxed)", l: 5, w: 3.5, h: 2.5, weight: 0.4, qty: 1, fragility: "delicate", value: 30 },
      { name: "Laptop stand", l: 11, w: 9.5, h: 2.25, weight: 2.3, qty: 1, value: 40 },
      { name: "Keyboard (boxed)", l: 17.5, w: 6, h: 1.75, weight: 1.9, qty: 1, fragility: "delicate", value: 70 },
    ],
  },
  {
    name: "Running gear",
    lines: [
      { name: "Energy gels", l: 6, w: 4, h: 3, weight: 1.0, qty: 1, value: 18 },
      { name: "Water bottle (boxed)", l: 3.25, w: 3.25, h: 10, weight: 0.7, qty: 1, upright: true, value: 25 },
      { name: "Socks, 3-pack", l: 8, w: 5, h: 1.5, weight: 0.4, qty: 2, value: 14 },
      { name: "Shoebox", l: 13, w: 8.5, h: 5, weight: 2.4, qty: 1, value: 90 },
    ],
  },
  {
    name: "Wine and glasses",
    lines: [
      { name: "Wine glass (boxed)", l: 4, w: 4, h: 9.5, weight: 0.9, qty: 4, upright: true, fragile: true, fragility: "fragile", value: 15 },
      { name: "Corkscrew", l: 6, w: 2, h: 1.5, weight: 0.3, qty: 1, value: 12 },
      { name: "Wine bottle (boxed)", l: 3.75, w: 3.75, h: 12, weight: 3.4, qty: 2, upright: true, fragile: true, fragility: "fragile", value: 30 },
    ],
  },
  {
    name: "Home gym (too big for one carton)",
    lines: [
      { name: "Resistance bands", l: 8, w: 6, h: 3, weight: 1.2, qty: 2, value: 20 },
      { name: "Yoga block", l: 9, w: 6, h: 4, weight: 0.8, qty: 2, value: 15 },
      { name: "Kettlebell, 15 lb (boxed)", l: 9, w: 7, h: 10, weight: 15.5, qty: 2, upright: true, value: 45 },
      { name: "Dumbbell pair, 10 lb", l: 12, w: 8, h: 5, weight: 20.5, qty: 2, value: 40 },
    ],
  },
];
