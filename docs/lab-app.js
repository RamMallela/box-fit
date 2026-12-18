import { generateOrders, packForDisplay, CANDIDATES, CATALOG, PRICES, readOrders, ordersCSV } from "./lab.js?v=3.5.0";
import { createViewer } from "./viewer.js?v=3.5.0";

const $ = (s) => document.querySelector(s);
const money = (x) => `$${x.toFixed(2)}`;
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const int = (x) => Math.round(x).toLocaleString("en-US");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const state = { n: 10000, seed: 2026, upload: null, prices: { ...PRICES }, comply: false, k: 8, result: null, orders: null, example: null, running: false };
$("#sku-count").textContent = CATALOG.length;

/* ---------- Worker ---------- */

const worker = new Worker(new URL("./lab-worker.js?v=3.5.0", import.meta.url), { type: "module" });
worker.onmessage = ({ data }) => {
  if (data.type === "progress") {
    $("#progress i").style.width = `${Math.round(data.p * 100)}%`;
    $("#status").textContent = `Packing ${int(state.n)} orders against ${CANDIDATES.length} carton sizes… ${Math.round(data.p * 100)}%`;
    return;
  }
  state.running = false;
  state.result = data.result;
  $("#progress").style.visibility = "hidden";
  const n = data.used ?? state.n;
  $("#status").textContent = data.repriced
    ? `Repriced ${int(state.result.n)} orders in ${(data.totalMs / 1000).toFixed(1)} s.`
    : `Packed ${int(n)} ${state.upload ? "of your" : ""} orders against ${CANDIDATES.length} sizes (${int(data.packs)} packing runs) and chose 12 assortments in ${(data.totalMs / 1000).toFixed(1)} s.` +
      (data.dropped ? ` ${int(data.dropped)} order${data.dropped > 1 ? "s" : ""} that no candidate carton holds were left out.` : "");
  setBusy(false);
  render();
};
worker.onerror = () => {
  $("#status").textContent = "The lab couldn't start its background worker. Open this page from a web server (not as a local file) in a current browser.";
  $("#progress").style.visibility = "hidden";
  setBusy(false);
};

function run() {
  state.running = true;
  state.example = null;
  state.orders = state.upload ? state.upload.orders : generateOrders(state.n, state.seed);
  setBusy(true);
  $("#progress").style.visibility = "visible";
  $("#progress i").style.width = "0";
  worker.postMessage({ type: "run", n: state.n, seed: state.seed, prices: state.prices, comply: state.comply, orders: state.upload ? state.upload.orders : undefined });
}

/* ---------- Your own orders ---------- */

$("#orders-template").addEventListener("click", (e) => {
  e.preventDefault();
  const blob = new Blob([ordersCSV(generateOrders(50, 7))], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "box-fit-orders-template.csv" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("#orders-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f || state.running) return;
  const note = $("#upload-note");
  note.hidden = false;
  if (f.size > 25e6) { note.innerHTML = `<span class="err">That file is over 25 MB. Try a sample of your orders.</span>`; return; }
  const { orders, errors, skipped } = readOrders(await f.text());
  const errs = errors.slice(0, 5).map((x) => `<span class="err">${esc(x)}</span>`).join("") + (errors.length > 5 ? `<span class="err">…and more.</span>` : "");
  if (orders.length < 20) {
    note.innerHTML = `${esc(f.name)}: ${orders.length ? `only ${orders.length} usable order${orders.length > 1 ? "s" : ""}` : "no usable orders"}; the lab needs at least 20.${errs}`;
    return;
  }
  state.upload = { name: f.name, orders };
  state.n = orders.length;
  note.innerHTML = `Using <strong>${esc(f.name)}</strong>: ${int(orders.length)} orders.` +
    (skipped ? ` ${int(skipped)} ${skipped > 1 ? "orders" : "order"} with an item bigger than the largest carton, or over 50 lb, ${skipped > 1 ? "were" : "was"} left out.` : "") +
    ` <button type="button" id="use-generated">Use generated orders instead</button>${errs}`;
  run();
});
$("#upload-note").addEventListener("click", (e) => {
  if (e.target.id !== "use-generated" || state.running) return;
  state.upload = null;
  state.n = +document.querySelector("#n-seg button[aria-pressed=true]").dataset.n;
  $("#upload-note").hidden = true;
  run();
});

function setBusy(b) {
  document.querySelectorAll("#n-seg button, #reseed, #prices button, #comply").forEach((x) => (x.disabled = b));
  // Sample size and reseeding only apply to generated orders.
  if (!b && state.upload) document.querySelectorAll("#n-seg button, #reseed").forEach((x) => (x.disabled = true));
}

$("#n-seg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-n]");
  if (!b || state.running || state.upload || +b.dataset.n === state.n) return;
  state.n = +b.dataset.n;
  document.querySelectorAll("#n-seg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  run();
});
$("#reseed").addEventListener("click", () => { if (!state.running) { state.seed = Math.floor(Math.random() * 1e9); run(); } });

const form = $("#prices");
form.postageBase.value = PRICES.postageBase;
form.postagePerLb.value = PRICES.postagePerLb;
form.board100.value = +(PRICES.boardPerSqIn * 100).toFixed(4);
form.fill100.value = +(PRICES.fillPerCuIn * 100).toFixed(4);
form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.running) return;
  const v = (name) => Math.max(0, parseFloat(form[name].value) || 0);
  state.prices = { postageBase: v("postageBase"), postagePerLb: v("postagePerLb"), boardPerSqIn: v("board100") / 100, fillPerCuIn: v("fill100") / 100 };
  state.running = true;
  setBusy(true);
  $("#status").textContent = "Repricing…";
  worker.postMessage({ type: "reprice", prices: state.prices, comply: state.comply });
});
$("#comply").addEventListener("change", (e) => {
  state.comply = e.target.checked;
  if (!state.result) return;
  state.running = true;
  setBusy(true);
  $("#status").textContent = state.comply ? "Choosing sizes that keep orders within the EU limit…" : "Choosing sizes on cost alone…";
  worker.postMessage({ type: "reprice", prices: state.prices, comply: state.comply });
});

/* ---------- Rendering ---------- */

const kRange = $("#k");
kRange.addEventListener("input", () => { state.k = +kRange.value; state.example = null; render(); });

function current() {
  return state.result.byK[state.k - 1];
}

function render() {
  if (!state.result) return;
  $("#k-val").textContent = `${state.k} size${state.k > 1 ? "s" : ""}`;
  renderCurve();
  renderKpi();
  renderSizes();
  renderFill();
  if (!state.example) showExample(0, 0);
}

function renderKpi() {
  const r = state.result, c = current();
  const std = r.standard.perOrder, floor = r.bound / r.n;
  $("#hero").textContent = money(c.perOrder);
  const diff = c.perOrder - std;
  const fillAvg = c.fills.reduce((s, f) => s + f, 0) / c.fills.length;
  const stdFill = r.standard.fills.reduce((s, f) => s + f, 0) / r.standard.fills.length;
  const facts = [
    ["Versus the standard 14 sizes", `<span class="${diff < -0.005 ? "good" : diff > 0.005 ? "bad" : ""}">${diff <= 0 ? "−" : "+"}${money(Math.abs(diff))} per order</span>`],
    ["Per 100,000 orders", `<span class="${diff < -0.005 ? "good" : diff > 0.005 ? "bad" : ""}">${diff <= 0 ? "saves" : "costs"} $${int(Math.abs(diff) * 100000)}</span>`],
    ["Above the all-30-sizes floor", pct(c.perOrder / floor - 1, 1)],
    ["Within the EU's 50% empty-space limit", `<span class="${c.compliance >= 0.995 ? "good" : c.compliance < r.standard.compliance ? "bad" : ""}">${pct(c.compliance, 1)} of orders</span> <span style="color:var(--muted)">(standard: ${pct(r.standard.compliance, 1)}; at most ${pct(r.achievable, 0)} with any of the 30 sizes)</span>`],
    ["Average carton fill", `${pct(fillAvg)} <span style="color:var(--muted)">(standard: ${pct(stdFill)})</span>`],
    ["Billed weight per order", `${(c.billable / r.n).toFixed(1)} lb for ${(c.actual / r.n).toFixed(1)} lb of goods`],
    ["Cost split", `postage ${money(c.breakdown.postage / r.n)}, board ${money(c.breakdown.board / r.n)}, fill ${money(c.breakdown.fill / r.n)}`],
  ];
  $("#facts").innerHTML = facts.map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("");
}

function renderSizes() {
  const c = current();
  const maxShare = Math.max(...c.cartons.map((x) => x.share));
  $("#sizes").innerHTML = c.cartons.map((x, i) => `
    <tr data-i="${i}" class="${state.example?.carton === i ? "active" : ""}">
      <td>${x.carton.name}</td>
      <td><div class="share"><div class="track" aria-hidden="true"><i style="width:${(x.share / maxShare) * 100}%"></i></div><span>${pct(x.share, x.share < 0.01 ? 1 : 0)}</span></div></td>
      <td class="r">${pct(x.avgFill)}</td>
      <td class="r"><button class="btn-quiet see" type="button" data-i="${i}" ${x.examples.length ? "" : "disabled"} aria-label="See an order packed in ${x.carton.name}">See one</button></td>
    </tr>`).join("");
}
$("#sizes").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (b) showExample(+b.dataset.i, 0);
});
$("#next-example").addEventListener("click", () => {
  if (!state.example) return showExample(0, 0);
  const cartons = current().cartons;
  let { carton, ex } = state.example;
  ex++;
  if (ex >= cartons[carton].examples.length) { ex = 0; carton = (carton + 1) % cartons.length; }
  showExample(carton, ex);
});

const viewer = createViewer($("#viewer"), { label: (it) => `${it.name}${it.fragile ? ", fragile" : ""}${it.upright ? ", this side up" : ""}` });

function showExample(cartonIndex, ex) {
  const pc = current().cartons[cartonIndex];
  if (!pc || !pc.examples.length) return;
  state.example = { carton: cartonIndex, ex };
  const order = state.orders[pc.examples[ex] - 1];
  const packed = packForDisplay(order, pc.carton);
  viewer.show([{ carton: pc.carton, placed: packed.placed, cog: packed.stats.cog }], { animate: true });
  const items = order.lines.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ""}${esc(l.name)}`).join(", ");
  $("#example-items").innerHTML = `Order ${order.id} in the ${pc.carton.name}: ${items}. ${pct(packed.stats.fill)} full, billed as ${packed.stats.billable} lb.` +
    (packed.ok ? "" : " (The full search can't reproduce the lab's fit here.)");
  document.querySelectorAll("#sizes tr").forEach((tr) => tr.classList.toggle("active", +tr.dataset.i === cartonIndex));
}

/* ---------- Charts (plain SVG) ---------- */

function niceTicks(lo, hi, count = 5) {
  const span = hi - lo, step0 = span / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(6));
  return ticks;
}

function tipAt(box, x, y, html) {
  const tip = box.querySelector(".chart-tip");
  if (html == null) { tip.style.opacity = 0; return; }
  tip.innerHTML = html;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
  tip.style.opacity = 1;
}

function renderCurve() {
  const r = state.result, box = $("#curve");
  const W = box.clientWidth || 600, H = Math.round(Math.min(340, Math.max(240, W * 0.5)));
  const m = { t: 16, r: 18, b: 38, l: 56 };
  const std = r.standard.perOrder, floor = r.bound / r.n;
  // k = 1 and 2 cost several times more and would flatten the rest of the curve, so they're listed below instead.
  const pts = r.byK.filter((d) => d.k >= 3);
  const ys = [...pts.map((d) => d.perOrder), std, floor];
  const lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo) * 0.08;
  const ticks = niceTicks(lo - pad, hi + pad, 5);
  const y0 = Math.min(ticks[0], lo - pad), y1 = Math.max(ticks[ticks.length - 1], hi + pad);
  const X = (k) => m.l + ((k - 3) / 9) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const line = pts.map((d, i) => `${i ? "L" : "M"}${X(d.k).toFixed(1)},${Y(d.perOrder).toFixed(1)}`).join("");
  const sel = r.byK[state.k - 1];
  box.querySelector("svg")?.remove();
  box.insertAdjacentHTML("afterbegin", `
    <svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Cost per order falls from ${money(pts[0].perOrder)} with 3 sizes to ${money(pts[pts.length - 1].perOrder)} with 12; the standard 14 sizes cost ${money(std)} and stocking all 30 costs ${money(floor)}.">
      ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/>
        <text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">$${t.toFixed(2)}</text>`).join("")}
      ${pts.map((d) => `<text x="${X(d.k)}" y="${H - m.b + 18}" text-anchor="middle">${d.k}</text>`).join("")}
      <text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle">Number of carton sizes stocked</text>
      <line x1="${m.l}" x2="${W - m.r}" y1="${Y(std)}" y2="${Y(std)}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="5 4"/>
      ${W >= 520 ? `<text x="${W - m.r}" y="${Y(std) - 6}" text-anchor="end">Standard 14 sizes ${money(std)}</text>` : ""}
      <line x1="${m.l}" x2="${W - m.r}" y1="${Y(floor)}" y2="${Y(floor)}" stroke="var(--good)" stroke-width="1.5" stroke-dasharray="5 4"/>
      ${W >= 520 ? `<text x="${W - m.r}" y="${Y(floor) + 16}" text-anchor="end">All 30 sizes ${money(floor)}</text>` : ""}
      ${sel.k >= 3 ? `<line x1="${X(sel.k)}" x2="${X(sel.k)}" y1="${m.t}" y2="${H - m.b}" stroke="var(--rule)" stroke-width="1"/>` : ""}
      <path d="${line}" fill="none" stroke="var(--chart)" stroke-width="2" stroke-linejoin="round"/>
      ${pts.map((d) => `<circle cx="${X(d.k)}" cy="${Y(d.perOrder)}" r="${d.k === state.k ? 7 : 4.5}" fill="${d.k === state.k ? "var(--chart)" : "var(--surface)"}" stroke="var(--chart)" stroke-width="2"/>`).join("")}
      ${sel.k >= 3 ? `<text class="label-strong" x="${X(sel.k)}" y="${Y(sel.perOrder) + (sel.perOrder < (std + floor) / 2 ? 24 : -14)}" text-anchor="middle" paint-order="stroke" stroke="var(--surface)" stroke-width="4">${money(sel.perOrder)}</text>` : ""}
      ${pts.map((d) => `<rect data-k="${d.k}" x="${X(d.k) - (W - m.l - m.r) / 18}" y="${m.t}" width="${(W - m.l - m.r) / 9}" height="${H - m.t - m.b}" fill="transparent" style="cursor:pointer"/>`).join("")}
    </svg>`);
  const svg = box.querySelector("svg");
  svg.addEventListener("mousemove", (e) => {
    const k = +e.target.dataset?.k;
    if (!k) return tipAt(box, 0, 0, null);
    const d = r.byK[k - 1];
    tipAt(box, X(k) * box.clientWidth / W, Y(d.perOrder) * box.clientWidth / W,
      `<strong>${k} sizes: ${money(d.perOrder)}</strong> per order<br>${d.set.map((j) => CANDIDATES[j].name).join(", ")}`);
  });
  svg.addEventListener("mouseleave", () => tipAt(box, 0, 0, null));
  svg.addEventListener("click", (e) => {
    const k = +e.target.dataset?.k;
    if (k) { state.k = k; kRange.value = k; state.example = null; render(); }
  });
  $("#leg-std").textContent = money(std);
  $("#leg-floor").textContent = money(floor);
  $("#offchart").textContent = `Off the chart: 1 size costs ${money(r.byK[0].perOrder)} per order and 2 sizes cost ${money(r.byK[1].perOrder)}, because most orders then ship in a carton far too big.`;
  $("#curve-table").innerHTML = r.byK.map((d) => `<tr><td>${d.k}</td><td class="r">${money(d.perOrder)}</td><td class="r">${pct(d.perOrder / floor - 1, 1)}</td><td>${d.set.map((j) => CANDIDATES[j].name).join(", ")}</td></tr>`).join("") +
    `<tr><td>Standard 14</td><td class="r">${money(std)}</td><td class="r">${pct(std / floor - 1, 1)}</td><td>${r.standard.set.map((j) => CANDIDATES[j].name).join(", ")}</td></tr>`;
}

function renderFill() {
  const r = state.result, c = current(), box = $("#fill");
  const bins = (fills) => {
    const b = new Array(10).fill(0);
    for (const f of fills) b[Math.min(9, Math.floor(f * 10))]++;
    return b.map((x) => x / fills.length);
  };
  const a = bins(c.fills), s = bins(r.standard.fills);
  $("#fill-legend-k").textContent = `Best ${state.k} size${state.k > 1 ? "s" : ""}`;
  $("#fill-th-k").textContent = `Best ${state.k}`;
  const W = box.clientWidth || 800, H = 230, m = { t: 12, r: 8, b: 38, l: 44 };
  const top = Math.max(...a, ...s);
  const ticks = niceTicks(0, top, 4);
  const yMax = Math.max(top, ticks[ticks.length - 1]);
  const Y = (v) => m.t + (1 - v / yMax) * (H - m.t - m.b);
  const bw = (W - m.l - m.r) / 10, barW = Math.max(4, (bw - 10) / 2);
  const bar = (x, v, color, i, which) => {
    const h = Math.max(0, H - m.b - Y(v));
    const r4 = Math.min(4, h, barW / 2);
    return `<path data-i="${i}" data-w="${which}" d="M${x},${H - m.b} V${H - m.b - h + r4} Q${x},${H - m.b - h} ${x + r4},${H - m.b - h} H${x + barW - r4} Q${x + barW},${H - m.b - h} ${x + barW},${H - m.b - h + r4} V${H - m.b} Z" fill="${color}"/>`;
  };
  box.querySelector("svg")?.remove();
  box.insertAdjacentHTML("afterbegin", `
    <svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Distribution of carton fill rates for the best ${state.k} sizes and the standard 14 sizes.">
      ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${Math.round(t * 100)}%</text>`).join("")}
      ${a.map((v, i) => bar(m.l + i * bw + 4, v, "var(--chart)", i, "k") + bar(m.l + i * bw + 6 + barW, s[i], "var(--chart-2)", i, "s")).join("")}
      ${a.map((_, i) => `<text x="${m.l + i * bw + bw / 2}" y="${H - m.b + 17}" text-anchor="middle">${i * 10}–${i * 10 + 10}%</text>`).join("")}
      <text x="${(m.l + W - m.r) / 2}" y="${H - 3}" text-anchor="middle">Share of the carton the order fills</text>
      ${a.map((_, i) => `<rect data-i="${i}" x="${m.l + i * bw}" y="${m.t}" width="${bw}" height="${H - m.t - m.b}" fill="transparent"/>`).join("")}
    </svg>`);
  const svg = box.querySelector("svg");
  svg.addEventListener("mousemove", (e) => {
    const i = e.target.dataset?.i;
    if (i == null) return tipAt(box, 0, 0, null);
    const scale = box.clientWidth / W;
    tipAt(box, (m.l + i * bw + bw / 2) * scale, Y(Math.max(a[i], s[i])) * scale,
      `<strong>${i * 10}–${+i * 10 + 10}% full</strong><br>Best ${state.k}: ${pct(a[i], 1)} of orders<br>Standard 14: ${pct(s[i], 1)}`);
  });
  svg.addEventListener("mouseleave", () => tipAt(box, 0, 0, null));
  $("#fill-table").innerHTML = a.map((v, i) => `<tr><td>${i * 10}–${i * 10 + 10}%</td><td class="r">${pct(v, 1)}</td><td class="r">${pct(s[i], 1)}</td></tr>`).join("");
}

let lastWidth = 0;
new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w === lastWidth || !state.result) return; // only width changes matter; avoids redraw loops
  lastWidth = w;
  renderCurve();
  renderFill();
}).observe($("#curve"));
run();
