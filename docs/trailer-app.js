import { TRAILER, LIMITS, SLIDER, MANIFESTS, planLoad, readManifest, manifestCSV } from "./trailer.js?v=3.5.0";
import { createViewer } from "./viewer.js?v=3.5.0";

const $ = (s) => document.querySelector(s);
const lb = (v) => `${Math.round(v).toLocaleString("en-US")} lb`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ftin = (inches) => { const f = Math.floor(inches / 12), i = Math.round(inches - f * 12); return i ? `${f} ft ${i} in` : `${f} ft`; };
const AXLES = [["steer", "Steer axle"], ["drives", "Drive tandem"], ["trailer", "Trailer tandem"], ["gross", "Gross"]];

const viewer = createViewer($("#viewer"), { label: (it) => it.name });
const truck = viewer.truck({ trailer: TRAILER, kingpin: TRAILER.kingpin, spread: SLIDER.spread, deckHeight: 50 });

const state = { sample: 0, pallets: MANIFESTS[0].pallets, name: MANIFESTS[0].name, strategy: "optimized", california: false, leg: 0, plans: {}, run: 0 };

function caption(html) {
  const el = $("#caption");
  if (!html) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.innerHTML = html;
}

/* ---------- Manifest ---------- */

function renderSamples() {
  $("#samples").innerHTML = MANIFESTS.map((m, i) => `<button type="button" data-i="${i}" aria-pressed="${state.sample === i}" title="${esc(m.about)}">${esc(m.name)}</button>`).join("") +
    (state.sample === -1 ? `<button type="button" aria-pressed="true">${esc(state.name)}</button>` : "");
}
function renderStops() {
  const stops = [...new Set(state.pallets.map((p) => p.stop))].sort((a, b) => a - b);
  const total = state.pallets.reduce((s, p) => s + p.weight, 0);
  $("#stops").innerHTML = stops.map((s) => {
    const ps = state.pallets.filter((p) => p.stop === s);
    const w = ps.reduce((a, p) => a + p.weight, 0);
    const kinds = [...new Set(ps.map((p) => p.desc))].slice(0, 2).join(", ");
    return `<li><span class="dot" style="background:var(--s${((s - 1) % 8) + 1})"></span><span>Stop ${s}<br><span class="m">${esc(kinds)}</span></span><span>${ps.length} pallets<br><span class="m">${lb(w)}</span></span></li>`;
  }).join("") + `<li><span></span><span><strong>Total</strong></span><span><strong>${state.pallets.length} pallets</strong><br><span class="m">${lb(total)}</span></span></li>`;
}

$("#samples").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (!b) return;
  state.sample = +b.dataset.i;
  state.pallets = MANIFESTS[state.sample].pallets;
  state.name = MANIFESTS[state.sample].name;
  $("#errors").textContent = "";
  update(true);
});
$("#template").addEventListener("click", (e) => {
  e.preventDefault();
  const blob = new Blob([manifestCSV(MANIFESTS[0].pallets)], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "box-fit-manifest-template.csv" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("#file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size > 2e6) { $("#errors").textContent = "That file is over 2 MB; a trailer manifest should be far smaller."; return; }
  const { pallets, errors } = readManifest(await f.text());
  $("#errors").innerHTML = errors.slice(0, 6).map(esc).join("<br>") + (errors.length > 6 ? `<br>…and ${errors.length - 6} more.` : "");
  if (!pallets.length || pallets.length > 60) return;
  state.sample = -1;
  state.pallets = pallets;
  state.name = f.name.replace(/\.csv$/i, "");
  update(true);
});

/* ---------- Plans ---------- */

$("#strategy").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-s]");
  if (!b || b.dataset.s === state.strategy) return;
  state.strategy = b.dataset.s;
  document.querySelectorAll("#strategy button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  show(true);
});
$("#california").addEventListener("change", (e) => { state.california = e.target.checked; update(true); });
$("#legs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-l]");
  if (!b) return;
  state.leg = +b.dataset.l;
  renderScale();
});

function update(animate) {
  renderSamples();
  renderStops();
  state.plans = {
    optimized: planLoad(state.pallets, "optimized", { california: state.california }),
    listed: planLoad(state.pallets, "listed", { california: state.california }),
  };
  renderLegTable();
  show(animate);
}

const plan = () => state.plans[state.strategy];
const status = (u) => (u > 1.0001 ? "over" : u > 0.97 ? "near" : "ok");

function show(animate) {
  state.run++;
  state.leg = 0;
  const p = plan();
  caption(null);
  if (!p.fits) {
    $("#verdict").textContent = "Doesn't fit";
    $("#verdict").className = "big bad";
    $("#verdict-sub").textContent = p.reason === "empty" ? "The manifest has no pallets." : `It needs ${p.rowsNeeded} rows of floor even after safe stacking, and a 53 ft trailer has 15.`;
    $("#legs").innerHTML = ""; $("#gauges").innerHTML = ""; $("#facts").innerHTML = ""; $("#plan-table").innerHTML = "";
    truck.load([]);
    return;
  }
  truck.slider(p.rear);
  truck.load(p.rows, { animate: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches, speed: 2.5 });
  renderScale();
  renderPlanTable();
}

function renderScale() {
  const p = plan();
  if (!p.fits) return;
  const leg = p.legs[state.leg];
  const bad = p.legs.filter((l) => !l.ok);
  const verdict = $("#verdict");
  if (!bad.length) {
    verdict.textContent = "Legal on every leg";
    verdict.className = "big ok";
  } else {
    // Headline the worst violation anywhere on the route.
    const w = worstOver(p);
    verdict.textContent = `${w.name} over by ${lb(w.over)}`;
    verdict.className = "big bad";
  }
  const other = state.plans[state.strategy === "optimized" ? "listed" : "optimized"];
  const ow = other.fits && !other.ok ? worstOver(other) : null;
  const w = bad.length ? worstOver(p) : null;
  $("#verdict-sub").textContent = !bad.length
    ? (state.strategy === "optimized" && ow ? `Loaded as listed, the ${ow.name.toLowerCase()} would be ${lb(ow.over)} over, ${ow.leg.toLowerCase()}.` : `Busiest axle: ${Math.round(p.maxUtil * 100)}% of its limit, ${p.worstLeg.toLowerCase()}.`)
    : `${w.leg}${bad.length > 1 ? `; overweight on ${bad.length} legs in all` : ""}. ${state.strategy === "listed" && other.ok ? "The optimized plan is legal throughout." : ""}`;
  $("#legs").innerHTML = p.legs.map((l, i) => `<button type="button" data-l="${i}" aria-pressed="${i === state.leg}" class="${l.ok ? "" : "bad"}">${esc(l.label.replace("Leaving the warehouse", "Leaving"))}</button>`).join("");
  $("#gauges").innerHTML = AXLES.map(([k, name]) => {
    const v = leg.loads[k], u = v / LIMITS[k];
    // The limit sits at 85% of the bar, so overweight shows past the line.
    return `<div class="g"><div class="top"><span class="k">${name}</span><span class="num ${status(u) === "over" ? "bad" : ""}">${lb(v)} <span style="color:var(--muted)">/ ${(LIMITS[k] / 1000).toFixed(0)}k</span></span></div>
      <div class="bar" role="img" aria-label="${name}: ${lb(v)} of ${lb(LIMITS[k])}"><i class="${status(u)}" style="width:${Math.min(100, u * 85)}%"></i><span class="cap" style="left:85%"></span></div></div>`;
  }).join("");
  const lat = p.lateral;
  $("#facts").innerHTML = [
    ["Trailer tandems", `rear axle ${ftin(p.rear)} behind the kingpin`],
    ["At the nose", p.gap ? `${p.gap} in gap, braced with load bars` : "tight against the wall"],
    ["Pallets stacked", p.stacks ? `${p.stacks} pair${p.stacks > 1 ? "s" : ""}` : "none"],
    ["Left and right", `${lb(lat.left)} / ${lb(lat.right)}`],
    ["Floor used", `${p.rows.length} of 15 rows`],
  ].map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("");
  truck.setLoads(leg.loads, LIMITS);
}

/** The single biggest overage on any axle, on any leg. */
function worstOver(p) {
  let best = null;
  for (const l of p.legs) for (const [k, name] of AXLES) if (l.over[k] > 0.5 && (!best || l.over[k] > best.over)) best = { name, over: l.over[k], leg: l.label };
  return best;
}

function renderLegTable() {
  const rows = [];
  const o = state.plans.optimized, l = state.plans.listed;
  if (!o.fits) { $("#leg-table").innerHTML = `<tr><td colspan="6">The manifest doesn't fit in one trailer.</td></tr>`; return; }
  o.legs.forEach((leg, i) => {
    for (const [name, p] of [["Optimized", o], ["As listed", l]]) {
      const g = p.legs[i];
      rows.push(`<tr><td>${name === "Optimized" ? esc(leg.label) : ""}</td><td>${name}</td>${AXLES.map(([k]) => `<td class="r ${status(g.loads[k] / LIMITS[k])}">${lb(g.loads[k])}</td>`).join("")}</tr>`);
    }
  });
  $("#leg-table").innerHTML = rows.join("");
}

function renderPlanTable() {
  const p = plan();
  // A stack lists its bottom pallet first; read it as "top on bottom".
  const cell = (u) => (u ? u.pallets.slice().reverse().map((x) => `${esc(x.desc)}, ${x.weight.toLocaleString("en-US")} lb`).join(" <span style='color:var(--muted)'>on</span> ") : "–");
  $("#plan-table").innerHTML = p.rows.map((r, i) => `<tr><td>${i + 1}</td><td><span class="dot" style="display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--s${((r.stop - 1) % 8) + 1})"></span>${r.stop}</td><td>${cell(r.left)}</td><td>${cell(r.right)}</td></tr>`).join("");
}

/* ---------- The route ---------- */

$("#route").addEventListener("click", async () => {
  const p = plan();
  if (!p.fits) return;
  const run = ++state.run;
  $("#route").disabled = true;
  await truck.load(p.rows);
  for (let i = 0; i < p.legs.length && run === state.run; i++) {
    state.leg = i;
    renderScale();
    const l = p.legs[i];
    caption(`<strong>${esc(l.label)}</strong>, on the way to stop ${l.toStop}: ${l.ok ? "legal" : `<span style="color:var(--bad)">overweight</span>`}, busiest axle ${Math.round(l.maxUtil * 100)}% of its limit.`);
    await new Promise((r) => setTimeout(r, 1600));
    if (run !== state.run) break;
    await truck.unload(l.toStop, { speed: 1.4 });
  }
  $("#route").disabled = false;
  if (run === state.run) {
    // Put the load back, so the scale and the trailer agree again.
    await truck.load(p.rows);
    state.leg = 0;
    renderScale();
    caption(`Route done. ${p.ok ? "Legal on every leg." : "Overweight on at least one leg: try the optimized plan."} The load is back as it left the warehouse.`);
  }
});
$("#reload").addEventListener("click", () => { state.run++; caption(null); truck.load(plan().rows, { animate: true, speed: 2.5 }).then(() => { state.leg = 0; renderScale(); }); });

update(true);
