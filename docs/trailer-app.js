import { TRAILERS, TRACTORS, RULES, FREIGHT, MANIFESTS, makeRig, planLoad, readManifest, manifestCSV, DIESEL_LB_PER_GAL } from "./trailer.js?v=3.6.1";
import { createViewer } from "./viewer.js?v=3.6.1";

const $ = (s) => document.querySelector(s);
const lb = (v) => `${Math.round(v).toLocaleString("en-US")} lb`;
const k = (v) => `${(v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ftin = (inches) => { const f = Math.floor(inches / 12), i = Math.round(inches - f * 12); return i ? `${f} ft ${i} in` : `${f} ft`; };
const AXLE_NAMES = { steer: "Steer axle", drives: "Drive tandem", trailer: "Trailer tandem", inner: "Drives + trailer", gross: "Gross" };
const axlesOf = (limits) => ["steer", "drives", "trailer", ...(limits.inner ? ["inner"] : []), "gross"];
const MAX_STOPS = 10;

const viewer = createViewer($("#viewer"), { label: (it) => it.name });

const state = {
  sample: 0, pallets: MANIFESTS[0].pallets.map((p) => ({ ...p })), name: MANIFESTS[0].name,
  strategy: "optimized", leg: 0, plans: {}, run: 0,
  setup: { trailer: "van53", tractor: "sleeper", fuel: 1, rules: "us" },
  custom: { ...RULES.us, kpraFt: 41 },
};
let rig = makeRig(state.setup);
let truck = null, truckKey = "";

function caption(html) {
  const el = $("#caption");
  if (!html) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.innerHTML = html;
}

/* ---------- Truck and rules ---------- */

const opts = (obj, sel) => Object.entries(obj).map(([id, o]) => `<option value="${id}" ${id === sel ? "selected" : ""}>${esc(o.name)}</option>`).join("");
$("#eq-trailer").innerHTML = opts(TRAILERS, state.setup.trailer);
$("#eq-tractor").innerHTML = opts(TRACTORS, state.setup.tractor);
$("#eq-rules").innerHTML = opts(RULES, state.setup.rules) + `<option value="custom">Your own limits</option>`;

const CUSTOM_FIELDS = { steer: "#c-steer", drives: "#c-drives", trailer: "#c-trailer", gross: "#c-gross" };
function fillCustom() {
  for (const [key, sel] of Object.entries(CUSTOM_FIELDS)) $(sel).value = state.custom[key];
  $("#c-kpra").value = state.custom.kpraFt ?? "";
  $("#c-bridge").checked = state.custom.bridge;
}
fillCustom();

function rulesSpec() {
  if (state.setup.rules !== "custom") return state.setup.rules;
  const c = state.custom;
  return { steer: c.steer, drives: c.drives, trailer: c.trailer, gross: c.gross, kpra: c.kpraFt ? c.kpraFt * 12 : null, bridge: c.bridge };
}

function setupChanged() {
  rig = makeRig({ ...state.setup, rules: rulesSpec() });
  $("#custom").hidden = state.setup.rules !== "custom";
  $("#fuel-out").textContent = `${Math.round(state.setup.fuel * 100)}%`;
  const T = rig.trailer, C = rig.tractor, R = rig.rules;
  $("#setup-sum").textContent = `${T.name}, ${C.name.toLowerCase()}, ${state.setup.rules === "custom" ? "your own limits" : R.name}`;
  const tractorLb = C.steerEmpty + C.drivesEmpty;
  const cap = rig.slider.rearMax < T.slider.max ? `; tandems at most ${ftin(rig.slider.rearMax)} behind the kingpin` : "";
  $("#setup-note").textContent = `Empty: trailer ${lb(T.tare)}, tractor ${lb(tractorLb)} with ${Math.round(C.fuelGal * state.setup.fuel)} gal of diesel (${lb(C.fuelLb)}). Inside: ${ftin(T.length)} long, ${T.height} in high, ${rig.rows} pallet rows. Limits: steer ${k(R.steer)}, tandems ${k(R.drives)} and ${k(R.trailer)}, gross ${k(R.gross)}${R.bridge ? ", Bridge Formula" : ""}${cap}.`;
  update(true);
}

$("#eq-trailer").addEventListener("change", (e) => { state.setup.trailer = e.target.value; setupChanged(); });
$("#eq-tractor").addEventListener("change", (e) => { state.setup.tractor = e.target.value; setupChanged(); });
$("#eq-rules").addEventListener("change", (e) => { state.setup.rules = e.target.value; setupChanged(); });
let fuelTimer = 0;
$("#eq-fuel").addEventListener("input", (e) => {
  state.setup.fuel = e.target.value / 100;
  $("#fuel-out").textContent = `${e.target.value}%`;
  clearTimeout(fuelTimer);
  fuelTimer = setTimeout(setupChanged, 120);
});
$("#custom").addEventListener("change", (e) => {
  for (const [key, sel] of Object.entries(CUSTOM_FIELDS)) {
    const el = $(sel), v = Number(el.value);
    if (v >= Number(el.min) && v <= Number(el.max)) state.custom[key] = v;
    else el.value = state.custom[key];
  }
  const kp = $("#c-kpra").value === "" ? null : Number($("#c-kpra").value);
  if (kp === null || (kp >= 30 && kp <= 45)) state.custom.kpraFt = kp; else $("#c-kpra").value = state.custom.kpraFt ?? "";
  state.custom.bridge = $("#c-bridge").checked;
  setupChanged();
});

/* ---------- Manifest ---------- */

function renderSamples() {
  $("#samples").innerHTML = MANIFESTS.map((m, i) => `<button type="button" data-i="${i}" aria-pressed="${state.sample === i}" title="${esc(m.about)}">${esc(m.name)}</button>`).join("") +
    (state.sample === -1 ? `<button type="button" aria-pressed="true">${esc(state.name)}</button>` : "");
}
const stopsIn = () => [...new Set(state.pallets.map((p) => p.stop))].sort((a, b) => a - b);
function renderStops() {
  const total = state.pallets.reduce((s, p) => s + p.weight, 0);
  $("#stops").innerHTML = stopsIn().map((s) => {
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
  state.pallets = MANIFESTS[state.sample].pallets.map((p) => ({ ...p }));
  state.name = MANIFESTS[state.sample].name;
  $("#errors").textContent = "";
  update(true);
  renderEditor();
});
function download(name, text) {
  const blob = new Blob([text], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("#template").addEventListener("click", (e) => { e.preventDefault(); download("box-fit-manifest-template.csv", manifestCSV(MANIFESTS[0].pallets)); });
$("#ed-download").addEventListener("click", (e) => { e.preventDefault(); download(`${state.name.replace(/[^\w -]+/g, "").trim() || "my-load"}.csv`, manifestCSV(state.pallets)); });

async function readFile(f, errorsEl) {
  if (!f) return;
  if (f.size > 2e6) { errorsEl.textContent = "That file is over 2 MB; a trailer manifest should be far smaller."; return; }
  const { pallets, errors } = readManifest(await f.text(), rig);
  errorsEl.innerHTML = errors.slice(0, 6).map(esc).join("<br>") + (errors.length > 6 ? `<br>…and ${errors.length - 6} more.` : "");
  if (!pallets.length || pallets.length > rig.rows * 4) return;
  state.sample = -1;
  state.pallets = pallets;
  state.name = f.name.replace(/\.csv$/i, "");
  update(true);
  renderEditor();
}
$("#file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; readFile(f, $("#errors")); });
$("#ed-file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; readFile(f, $("#ed-errors")); });

/* ---------- Build your own ---------- */

let editTimer = 0;
function edited({ rerender = true } = {}) {
  if (state.sample !== -1) { state.sample = -1; state.name = "My load"; }
  if (rerender) renderEditor(); else renderEditorSummary();
  clearTimeout(editTimer);
  editTimer = setTimeout(() => update(false), 150);
}
let nextId = 1;
const newId = (stop) => `S${stop}-N${nextId++}`;
const preset = (kind) => {
  const f = FREIGHT[kind];
  return { desc: f.desc, weight: Math.round((f.w[0] + f.w[1]) / 20) * 10, height: Math.round((f.h[0] + f.h[1]) / 2), stackable: f.stackable };
};

function renderEditorSummary() {
  const total = state.pallets.reduce((s, p) => s + p.weight, 0), max = rig.rows * 4;
  $("#ed-sum").textContent = `${stopsIn().length} stop${stopsIn().length === 1 ? "" : "s"}, ${state.pallets.length} of at most ${max} pallets, ${lb(total)}`;
}
function renderEditor() {
  if ($("#editor").hidden) return;
  renderEditorSummary();
  const kinds = Object.entries(FREIGHT).map(([id, f]) => `<option value="${id}">${esc(f.desc)} (${f.w[0].toLocaleString("en-US")} to ${f.w[1].toLocaleString("en-US")} lb${f.stackable ? ", stackable" : ""})</option>`).join("");
  const roof = rig.trailer.height;
  $("#ed-body").innerHTML = stopsIn().map((s) => {
    const ps = state.pallets.map((p, i) => [p, i]).filter(([p]) => p.stop === s);
    const w = ps.reduce((a, [p]) => a + p.weight, 0);
    return `<section class="ed-stop" data-stop="${s}">
      <header><span class="dot" style="background:var(--s${((s - 1) % 8) + 1})"></span>Stop ${s} <span class="m">${ps.length} pallet${ps.length === 1 ? "" : "s"}, ${lb(w)}</span>
        <button type="button" class="ed-x" data-act="rmstop" aria-label="Remove stop ${s}">Remove stop</button></header>
      <table class="ed-rows"><thead><tr><th>Freight</th><th>Weight, lb</th><th>Height, in</th><th>Stacks</th><th></th></tr></thead><tbody>
      ${ps.map(([p, i]) => `<tr data-i="${i}">
        <td><input type="text" data-f="desc" value="${esc(p.desc)}" maxlength="40" aria-label="Freight"></td>
        <td><input type="number" data-f="weight" value="${p.weight}" min="1" max="4000" step="10" aria-label="Weight in pounds"></td>
        <td><input type="number" data-f="height" value="${p.height}" min="1" max="${roof}" step="1" aria-label="Height in inches"></td>
        <td><input type="checkbox" data-f="stackable" ${p.stackable ? "checked" : ""} aria-label="Another pallet can go on top"></td>
        <td><button type="button" class="ed-x" data-act="rm" aria-label="Remove this pallet">✕</button></td></tr>`).join("")}
      </tbody></table>
      <div class="ed-add">Add <input type="number" class="n" value="1" min="1" max="20" aria-label="How many pallets"> × <select class="kind" aria-label="Kind of freight">${kinds}</select><button type="button" class="btn-quiet" data-act="add">Add</button></div>
    </section>`;
  }).join("") || `<p class="m" style="padding:14px 0">No stops yet. Add a stop, then pallets for it.</p>`;
  $("#ed-addstop").disabled = stopsIn().length >= MAX_STOPS;
}

$("#build").addEventListener("click", () => { $("#editor").hidden = false; $(".manifest").hidden = true; renderEditor(); truck?.draw(); $("#ed-done").focus(); });
$("#ed-done").addEventListener("click", () => { $("#editor").hidden = true; $(".manifest").hidden = false; truck?.draw(); $("#build").focus(); });
$("#ed-addstop").addEventListener("click", () => {
  const s = (stopsIn().at(-1) ?? 0) + 1;
  if (s > MAX_STOPS || state.pallets.length >= rig.rows * 4) return;
  state.pallets.push({ id: newId(s), stop: s, ...preset("dry") });
  edited();
  $("#ed-body").lastElementChild?.scrollIntoView({ block: "nearest" });
});
$("#ed-clear").addEventListener("click", () => {
  state.pallets = [{ id: newId(1), stop: 1, ...preset("dry") }];
  edited();
});
$("#ed-body").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const sec = b.closest(".ed-stop"), stop = +sec.dataset.stop;
  if (b.dataset.act === "rm") {
    state.pallets.splice(+b.closest("tr").dataset.i, 1);
    if (!state.pallets.some((p) => p.stop === stop)) renumber();
  } else if (b.dataset.act === "rmstop") {
    state.pallets = state.pallets.filter((p) => p.stop !== stop);
    renumber();
  } else if (b.dataset.act === "add") {
    const n = Math.max(1, Math.min(20, +sec.querySelector(".n").value || 1));
    const room = rig.rows * 4 - state.pallets.length;
    const kind = sec.querySelector(".kind").value;
    const last = state.pallets.map((p) => p.stop).lastIndexOf(stop);
    const add = Array.from({ length: Math.min(n, room) }, () => ({ id: newId(stop), stop, ...preset(kind) }));
    state.pallets.splice(last + 1, 0, ...add);
    if (n > room) $("#ed-errors").textContent = `Only ${room} more pallet${room === 1 ? "" : "s"} fit: a ${rig.trailer.name} holds at most ${rig.rows * 4}.`;
  }
  edited();
});
/** Keeps stops numbered 1..n in delivery order after one is removed. */
function renumber() {
  const stops = stopsIn();
  for (const p of state.pallets) p.stop = stops.indexOf(p.stop) + 1;
}
$("#ed-body").addEventListener("change", (e) => {
  const el = e.target, tr = el.closest("tr[data-i]");
  if (!tr || !el.dataset.f) return;
  const p = state.pallets[+tr.dataset.i], f = el.dataset.f;
  if (f === "stackable") p.stackable = el.checked;
  else if (f === "desc") p.desc = el.value.trim() || "Pallet";
  else {
    const v = Math.round(Number(el.value));
    const max = f === "weight" ? 4000 : rig.trailer.height;
    if (!(v >= 1 && v <= max)) { el.classList.add("bad"); $("#ed-errors").textContent = `${f === "weight" ? "Weight" : "Height"} should be between 1 and ${max.toLocaleString("en-US")}.`; return; }
    el.classList.remove("bad");
    $("#ed-errors").textContent = "";
    p[f] = v;
  }
  edited({ rerender: false });
});

/* ---------- Plans ---------- */

$("#strategy").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-s]");
  if (!b || b.dataset.s === state.strategy) return;
  state.strategy = b.dataset.s;
  document.querySelectorAll("#strategy button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  show(true);
});
$("#legs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-l]");
  if (!b) return;
  state.leg = +b.dataset.l;
  renderScale();
});

function update(animate) {
  // A new trailer or tractor needs a new model; everything else reuses it.
  const key = `${state.setup.trailer}/${state.setup.tractor}`;
  if (key !== truckKey) { truck = viewer.truck({ rig, deckHeight: 50 }); truckKey = key; }
  renderSamples();
  renderStops();
  state.plans = {
    optimized: planLoad(state.pallets, "optimized", { rig }),
    listed: planLoad(state.pallets, "listed", { rig }),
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
    $("#verdict-sub").textContent = p.reason === "empty" ? "The load has no pallets yet."
      : p.reason === "too-tall" ? `${p.tall} pallet${p.tall > 1 ? "s are" : " is"} taller than the ${rig.trailer.name}'s ${p.roof} in inside height.`
      : `It needs ${p.rowsNeeded} rows of floor even after safe stacking, and a ${rig.trailer.name} has ${p.rowsAvailable}.`;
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
  const L = leg.limits;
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
    : `${w.leg}${bad.length > 1 ? `; overweight on ${bad.length} legs in all` : ""}. ${state.strategy === "listed" && other.fits && other.ok ? "The optimized plan is legal throughout." : state.strategy === "optimized" ? "The planner found no legal arrangement on this rig under these rules; try other equipment, different rules or fewer pallets." : ""}`;
  $("#legs").innerHTML = p.legs.map((l, i) => `<button type="button" data-l="${i}" aria-pressed="${i === state.leg}" class="${l.ok ? "" : "bad"}">${esc(l.label.replace("Leaving the warehouse", "Leaving"))}</button>`).join("");
  $("#gauges").innerHTML = axlesOf(L).map((key) => {
    const name = key === "inner" ? "Drives + trailer, Bridge Formula" : key === "gross" && L.gross < rig.limits.gross ? "Gross, Bridge Formula" : AXLE_NAMES[key];
    const v = leg.loads[key], u = v / L[key];
    // The limit sits at 85% of the bar, so overweight shows past the line.
    return `<div class="g"><div class="top"><span class="k">${name}</span><span class="num ${status(u) === "over" ? "bad" : ""}">${lb(v)} <span style="color:var(--muted)">/ ${k(L[key])}</span></span></div>
      <div class="bar" role="img" aria-label="${name}: ${lb(v)} of ${lb(L[key])}"><i class="${status(u)}" style="width:${Math.min(100, u * 85)}%"></i><span class="cap" style="left:85%"></span></div></div>`;
  }).join("");
  const lat = p.lateral;
  const cap = rig.slider.rearMax < rig.trailer.slider.max ? ` (limit ${ftin(rig.slider.rearMax)})` : "";
  $("#facts").innerHTML = [
    ["Trailer tandems", `rear axle ${ftin(p.rear)} behind the kingpin${cap}`],
    ["At the nose", p.gap ? `${p.gap} in gap, braced with load bars` : "tight against the wall"],
    ["Pallets stacked", p.stacks ? `${p.stacks} pair${p.stacks > 1 ? "s" : ""}` : "none"],
    ["Left and right", `${lb(lat.left)} / ${lb(lat.right)}`],
    ["Floor used", `${p.rows.length} of ${rig.rows} rows`],
  ].map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("");
  truck.setLoads(leg.loads, L);
}

/** The single biggest overage on any axle, on any leg. */
function worstOver(p) {
  let best = null;
  for (const l of p.legs) for (const key of axlesOf(l.limits)) if (l.over[key] > 0.5 && (!best || l.over[key] > best.over)) best = { name: key === "inner" ? "Drives + trailer (Bridge Formula)" : AXLE_NAMES[key], over: l.over[key], leg: l.label };
  return best;
}

function renderLegTable() {
  const rows = [];
  const o = state.plans.optimized, l = state.plans.listed;
  if (!o.fits) { $("#leg-head").innerHTML = ""; $("#leg-table").innerHTML = `<tr><td colspan="6">The load doesn't fit in this trailer.</td></tr>`; return; }
  const keys = axlesOf(o.limits);
  $("#leg-head").innerHTML = `<tr><th>Leg</th><th>Plan</th>${keys.map((key) => `<th class="r">${key === "inner" ? "Drives + trailer" : AXLE_NAMES[key].replace(" axle", "").replace(" tandem", "")}</th>`).join("")}</tr>`;
  o.legs.forEach((leg, i) => {
    for (const [name, p] of [["Optimized", o], ["As listed", l]]) {
      const g = p.legs[i];
      rows.push(`<tr><td>${name === "Optimized" ? esc(leg.label) : ""}</td><td>${name}</td>${keys.map((key) => `<td class="r ${status(g.loads[key] / g.limits[key])}">${lb(g.loads[key])}<br><span style="color:var(--muted);font-size:12px">of ${k(g.limits[key])}</span></td>`).join("")}</tr>`);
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

setupChanged();
