import { chooseCarton, STRATEGIES, vol, MAX_WEIGHT } from "./packer.js?v=3.6.0";
import { ORDERS } from "./orders.js?v=3.6.0";
import { createViewer } from "./viewer.js?v=3.6.0";
import { CLASSES, CLASS_ORDER, classOf, packOption, planOption, dropInput, OPTIONS, OPTION_ORDER, SAFETY } from "./protection.js?v=3.6.0";
import { decide } from "./decide.js?v=3.6.0";
import { loadRiskModel } from "./model.js?v=3.6.0";

const $ = (s) => document.querySelector(s);
const fmt = (n) => (Math.round(n * 100) / 100).toString();
const pct = (x) => `${Math.round(x * 100)}%`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const state = { preset: 0, lines: structuredClone(ORDERS[0].lines), strategy: "search", option: "auto", comply: false, model: null, decision: null, results: {}, playing: 0 };
/** The packaging in use: the model's pick in Auto mode (full protection until the model loads), or the one chosen. */
const chosen = () => (state.option === "auto" ? state.decision?.best?.option ?? "protected" : state.option);
const packWith = (lines, s, opts) => packOption(lines, chosen(), s, undefined, opts);

const viewer = createViewer($("#viewer"), {
  label: (it) => {
    const l = state.lines[it.line];
    if (!l) return it.name;
    const tags = [l.upright && "this side up", CLASSES[classOf(l)].label.toLowerCase()].filter(Boolean).join(", ");
    const wrap = it.wrap ? `, in ${fmt(it.wrap)} in of bubble wrap` : "";
    return `${l.name}: ${fmt(l.l)} × ${fmt(l.w)} × ${fmt(l.h)} in, ${fmt(l.weight)} lb, ${tags}${wrap}`;
  },
  onStep: (n, max) => setSteps(n, max),
});

/* ---------- Order panel ---------- */

function renderPresets() {
  $("#presets").innerHTML = ORDERS.map((o, i) =>
    `<li><button type="button" data-i="${i}" aria-pressed="${state.preset === i}">${esc(o.name.replace(/ \(.*\)$/, ""))}</button></li>`).join("");
}

function renderItems() {
  const units = state.lines.reduce((n, l) => n + l.qty, 0);
  $("#slip-count").textContent = units ? `${units} item${units > 1 ? "s" : ""}, ${fmt(state.lines.reduce((w, l) => w + l.qty * l.weight, 0))} lb` : "";
  if (!state.lines.length) {
    $("#items").innerHTML = `<li class="empty-list">No items yet. Pick a sample order above or add an item below.</li>`;
    return;
  }
  $("#items").innerHTML = state.lines.map((l, i) => `
    <li class="item">
      <span class="swatch" style="background:var(--s${(i % 8) + 1})" aria-hidden="true"></span>
      <span class="name">${esc(l.name)}${l.upright ? `<span class="tag">This side up</span>` : ""}<button type="button" class="cls" data-i="${i}" data-c="${classOf(l)}" aria-label="${esc(l.name)} is ${CLASSES[classOf(l)].label.toLowerCase()}. Change how fragile it is">${CLASSES[classOf(l)].label}</button></span>
      <span class="dims num">${fmt(l.l)} × ${fmt(l.w)} × ${fmt(l.h)} in, ${fmt(l.weight)} lb</span>
      <span class="qty">
        <button type="button" data-i="${i}" data-d="-1" aria-label="${l.qty === 1 ? "Remove" : "One fewer"} ${esc(l.name)}">${l.qty === 1 ? "×" : "−"}</button>
        <output class="num" aria-label="Quantity">${l.qty}</output>
        <button type="button" data-i="${i}" data-d="1" aria-label="One more ${esc(l.name)}">+</button>
      </span>
    </li>`).join("");
}

$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (!b) return;
  state.preset = +b.dataset.i;
  state.lines = structuredClone(ORDERS[state.preset].lines);
  update();
});

$("#items").addEventListener("click", (e) => {
  const c = e.target.closest("button.cls");
  if (c) {
    // Cycle sturdy, delicate, fragile: the protection plan, carton and drop test all follow.
    const line = state.lines[+c.dataset.i];
    const next = CLASS_ORDER[(CLASS_ORDER.indexOf(classOf(line)) + 1) % CLASS_ORDER.length];
    line.fragility = next;
    line.fragile = next === "fragile";
    state.preset = -1;
    update();
    document.querySelector(`#items button.cls[data-i="${c.dataset.i}"]`)?.focus();
    return;
  }
  const b = e.target.closest("button[data-d]");
  if (!b) return;
  const i = +b.dataset.i;
  state.lines[i].qty = Math.min(20, state.lines[i].qty + +b.dataset.d);
  if (state.lines[i].qty <= 0) state.lines.splice(i, 1);
  state.preset = -1;
  update();
});

$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const name = f.get("name").trim();
  const [l, w, h, weight] = ["l", "w", "h", "weight"].map((k) => parseFloat(f.get(k)));
  const err = $("#form-error");
  if (!name) return (err.textContent = "Give the item a name.");
  if (![l, w, h].every((n) => n > 0)) return (err.textContent = "Length, width and height must each be more than 0 inches.");
  if (!(weight >= 0)) return (err.textContent = "Enter a weight of 0 pounds or more.");
  if (Math.max(l, w, h) > 60) return (err.textContent = "Keep each side under 60 inches; the largest carton here is 24 inches long.");
  if (weight > MAX_WEIGHT) return (err.textContent = `Keep a single item under ${MAX_WEIGHT} lb, the most a carton here can hold.`);
  err.textContent = "";
  const fragility = f.get("fragility") || "sturdy";
  state.lines.push({ name, l, w, h, weight, qty: 1, upright: f.get("upright") === "on", fragility, fragile: fragility === "fragile" });
  state.preset = -1;
  e.target.reset();
  e.target.elements.name.focus();
  update();
});

/* ---------- Results ---------- */

$("#strategy").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-s]");
  if (!b || b.dataset.s === state.strategy) return;
  state.strategy = b.dataset.s;
  document.querySelectorAll("#strategy button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  show(true);
});

$("#packing").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-o]");
  if (!b || b.dataset.o === state.option) return;
  state.option = b.dataset.o;
  document.querySelectorAll("#packing button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  repack();
});
$("#comply").addEventListener("change", (e) => { state.comply = e.target.checked; repack(); });

function repack() {
  state.playing++;
  sim.result = null;
  state.decision = state.model && state.lines.length ? decide(state.lines, state.model, { comply: state.comply }) : null;
  drop.run = chosen() === "bare" ? "bare" : "prot";
  renderDecision();
  for (const s of Object.keys(STRATEGIES)) {
    const trace = [];
    const r = packWith(state.lines, s, { trace });
    state.results[s] = { ...r, trace };
  }
  renderCompare();
  renderPlan();
  show(true);
}

function update() {
  renderPresets();
  renderItems();
  repack();
}

/* ---------- Protection plan ---------- */

const money = (x) => `$${x.toFixed(2)}`;
const optionNotes = {
  bare: "Products only, loose in the carton: the smallest carton, and the most damage.",
  fill: (plan) => `Goods centered on a bed of ${plan.fill === "pillows" ? "air pillows" : "kraft paper"}, gaps filled. No wrap.`,
  wrap: (plan) => `Breakables wrapped to their class minimum, then ${plan.fill === "pillows" ? "air pillows" : "kraft paper"} around everything.`,
  protected: (plan) => (plan.lining ? `Wrap sized by physics, ${plan.lining} in lining on all six sides, ${plan.fill === "pillows" ? "air pillows" : "kraft paper"} in the gaps.` : "Nothing breakable: blocked in with kraft paper, no wrap needed."),
};

function renderPlan() {
  const lines = state.lines;
  const card = $("#plan-card");
  const r = state.results.search;
  if (!lines.length || !r?.carton) { card.hidden = true; $("#protect-note").textContent = lines.length ? "" : ""; return; }
  card.hidden = false;
  const opt = chosen(), plan = r.protection;
  const note = optionNotes[opt];
  $("#protect-note").textContent = (state.option === "auto" ? (state.decision ? `Auto: the model picks ${OPTIONS[opt].label.toLowerCase()}. ` : "Auto: loading the model… ") : "") + (typeof note === "function" ? note(plan) : note);
  $("#plan-h").textContent = `Protection plan: ${OPTIONS[opt].label.toLowerCase()}`;
  const fill = plan.fill === "pillows" ? "air pillows" : plan.fill === "paper" ? "crumpled kraft paper" : "nothing";
  $("#plan-lede").textContent = opt === "bare"
    ? "Bare: no wrap, no lining, no fill. Each item's only cushion is the carton board."
    : (plan.lining ? `A ${plan.lining} in lining on all six sides, set by the most fragile item, and each item's own wrap. ` : "") +
      `The space left is filled with ${fill}. An item's cushion is its wrap, plus the lining, plus part of any filled gap between it and the carton wall.`;
  const d = state.decision?.options.find((o) => o.option === opt);
  $("#plan-table").innerHTML = r.placed.map((p) => {
    const l = lines[p.line], cls = CLASSES[classOf(l)];
    const pr = d?.items.find((x) => x.uid === p.uid);
    const risk = pr ? `${Math.round(pr.g)} G, ${pr.p < 0.005 ? "<1" : Math.round(pr.p * 100)}%` : "–";
    return `<tr><td><span class="swatch" style="display:inline-block;margin-right:8px;background:var(--s${(p.line % 8) + 1})"></span>${esc(l.name)}</td>
      <td>${cls.label}, ${cls.rating} G</td><td class="r">${p.wrap ? `${fmt(p.wrap)} in` : "None"}</td><td class="r">${p.cushion ? `${fmt(Math.round(p.cushion * 10) / 10)} in` : "Board only"}</td>
      <td class="r">${risk}</td></tr>`;
  }).join("");
  $("#plan-note").innerHTML = d
    ? `Predicted shock is the model's typical value over randomized handling (drops from different heights onto any face, edge or corner, then truck vibration); the percentage is its chance of beating the item's rating.`
    : state.model === false ? "The damage-risk model couldn't load, so predicted shock isn't available." : "Loading the damage-risk model…";
}

/* ---------- Packaging decision ---------- */

const sim = { result: null, running: false };

function renderDecision() {
  const card = $("#decide-card");
  const dcs = state.decision;
  if (!state.lines.length) { card.hidden = true; return; }
  card.hidden = false;
  if (!dcs) {
    $("#decide-verdict").textContent = state.model === false ? "The damage-risk model couldn't load, so Auto falls back to full protection." : "Loading the damage-risk model…";
    $("#decide-table").innerHTML = "";
    return;
  }
  if (!dcs.best) {
    $("#decide-verdict").textContent = "This order needs more than one carton; the model prices single-carton orders.";
    $("#decide-table").innerHTML = "";
    return;
  }
  const b = dcs.best;
  $("#decide-verdict").innerHTML = `<strong>${b.label}</strong> in a ${b.r.carton.name}, at ${money(b.total)} expected per order. ${esc(dcs.reason)}`;
  const simCol = !!sim.result;
  $("#th-sim").hidden = !simCol;
  $("#decide-table").innerHTML = dcs.options.map((o) => {
    const s = sim.result?.[o.option];
    const simCell = simCol ? `<td class="r">${s ? `${s.damaged} of ${s.runs}<br><small class="muted">${pct(s.damaged / s.runs)} vs ${pct(o.risk.pAny)} predicted</small>` : "–"}</td>` : "";
    return `<tr class="${o === b ? "win" : ""}${state.comply && !o.compliant ? " out" : ""}">
      <td>${o === b ? "✓ " : ""}${o.label}</td><td>${o.r.carton.name}</td>
      <td class="r">${money(o.cost.ship)}</td><td class="r">${money(o.cost.materials + o.cost.labor)}</td>
      <td class="r">${pct(o.risk.pAny)}</td><td class="r">${money(o.risk.total)}</td><td class="r"><strong>${money(o.total)}</strong></td>
      <td class="r ${o.compliant ? "ok" : "broke"}">${pct(o.empty)}</td>${simCell}</tr>`;
  }).join("");
  $("#sim-note").textContent = simCol
    ? `Each packing went through ${sim.result.runs} randomized shipments in the physics simulation. The model never sees these runs; agreement here is the check.`
    : "";
}

$("#simulate").addEventListener("click", () => {
  const dcs = state.decision;
  if (!dcs?.best || sim.running) return;
  const runs = 8;
  sim.running = true;
  $("#simulate").disabled = true;
  $("#simulate").textContent = "Simulating 32 shipments…";
  const jobs = [];
  for (const o of dcs.options) {
    const d = dropInput(o.r);
    for (let k = 0; k < runs; k++) jobs.push({ key: `${o.option}|${k}`, carton: d.carton, placed: strip(d.placed), opts: { ...d.opts, fps: 1 }, seed: 1000 + k * 7 + OPTION_ORDER.indexOf(o.option) });
  }
  const done = (data) => {
    sim.running = false;
    $("#simulate").disabled = false;
    $("#simulate").textContent = "Check with physics";
    if (!data) return;
    const res = {};
    for (const o of dcs.options) {
      let damaged = 0;
      for (let k = 0; k < runs; k++) if (!data[`${o.option}|${k}`].survived) damaged++;
      res[o.option] = { damaged, runs };
    }
    res.runs = runs;
    if (state.decision === dcs) { sim.result = res; renderDecision(); }
  };
  physics(jobs, done, (msg) => { $("#sim-note").textContent = msg; done(null); });
});

const shipmentsOf = (r) => (r.carton ? [{ carton: r.carton, placed: r.placed, stats: r.stats }] : r.shipments ?? []);
const billedOf = (r) => shipmentsOf(r).reduce((s, x) => s + x.stats.billable, 0);
const sizeOf = (r) => shipmentsOf(r).reduce((s, x) => s + vol(x.carton), 0) || Infinity;

function renderCompare() {
  const rows = Object.entries(state.results);
  const best = Math.min(...rows.map(([, r]) => sizeOf(r)));
  const differ = rows.some(([, r]) => sizeOf(r) !== best);
  $("#compare").innerHTML = rows.map(([s, r]) => {
    const ships = shipmentsOf(r);
    if (!ships.length) return `<tr><td>${STRATEGIES[s].label}</td><td colspan="3">No carton fits</td></tr>`;
    const fill = ships.reduce((a, x) => a + x.stats.itemVolume, 0) / ships.reduce((a, x) => a + x.stats.cartonVolume, 0);
    const name = ships.length > 1 ? `${ships.length} cartons` : ships[0].carton.name;
    return `<tr class="${differ && sizeOf(r) === best ? "win" : ""}"><td>${STRATEGIES[s].label}</td><td>${name}</td>
      <td class="r">${pct(fill)}</td><td class="r">${billedOf(r)} lb</td></tr>`;
  }).join("");

  const s = state.results.search, l = state.results.largest, p = state.results.listed;
  let v = "";
  if (shipmentsOf(s).length) {
    const worst = [l, p].filter((r) => shipmentsOf(r).length).sort((a, b) => sizeOf(b) - sizeOf(a))[0];
    if (!worst || sizeOf(worst) === sizeOf(s)) v = "All three strategies land on the same carton for this order.";
    else {
      const name = worst === l ? "largest first" : "pick order";
      const cut = Math.round((1 - sizeOf(s) / sizeOf(worst)) * 100);
      v = `Search uses ${cut}% less carton than ${name}` + (billedOf(worst) > billedOf(s) ? `, so this order bills as ${billedOf(s)} lb instead of ${billedOf(worst)} lb.` : ".");
      if (sizeOf(l) > sizeOf(s)) v += " Here the search found an arrangement the largest-first rule misses.";
    }
  }
  $("#verdict").textContent = v;
}

function show(animate) {
  state.playing++;
  caption(null);
  const r = state.results[state.strategy];
  const ships = shipmentsOf(r);
  $("#tried").innerHTML = (r.tried || []).map((t) =>
    `<li><span>${t.carton.name}<span class="kind">${t.proven ? "Can't work" : "Didn't fit"}</span></span><span>${esc(t.why)}</span></li>`).join("") +
    (r.carton ? `<li class="chosen"><span>${r.carton.name}</span><span>Everything fits${r.how ? `, ${esc(r.how)}` : ""}</span></li>` : "") +
    (r.reason === "split" ? `<li class="chosen"><span>${ships.map((x) => x.carton.name).join(" + ")}</span><span>Split into ${ships.length} cartons</span></li>` : "");

  const notice = $("#notice");
  const watchable = state.strategy === "search" && r.carton && (r.trace.length > 1 || r.tried.length);
  $("#watch").disabled = !watchable;
  const dropOk = !!(r.carton && packOption(state.lines, chosen() === "bare" ? "protected" : "bare").carton);
  $("#drop").disabled = !dropOk;
  $("#drop").title = dropOk ? "" : "The drop test runs on orders that ship in one carton";
  $("#drop-card").hidden = true;
  $("#watch").title = watchable ? "" : "Pick Search and an order with more than one carton to try";

  const title = $("#result-title");
  const metrics = (billed, fill, empty) => {
    $("#m-billed").innerHTML = billed == null ? "–" : `${billed}<small> lb</small>`;
    $("#m-fill").textContent = fill == null ? "–" : pct(fill);
    $("#m-empty").textContent = empty == null ? "–" : pct(empty);
    const bar = $("#gauge-fill");
    bar.style.width = empty == null ? "0" : `${Math.min(100, empty * 100)}%`;
    bar.className = empty != null && empty > 0.5 ? "over" : "";
    $("#gauge").setAttribute("aria-label", empty == null ? "Empty space" : `Empty space ${pct(empty)}; the EU limit from 2030 is 50%`);
    $("#gauge-note").textContent = empty == null ? "Dashed line: the EU's 50% limit from 2030"
      : empty > 0.5 ? `Over the EU's 50% limit from 2030, by ${pct(empty - 0.5)}` : "Within the EU's 50% limit from 2030";
  };
  if (!ships.length) {
    $("#ship-label").textContent = "Ship in";
    title.textContent = r.reason === "empty" ? "No items" : "No carton fits";
    title.classList.add("small");
    metrics(null, null, null);
    $("#result-sub").textContent = "";
    $("#proof").textContent = "";
    $("#proof").className = "proof";
    $("#notice-text").innerHTML = r.reason === "empty"
      ? "Add an item to see it packed."
      : `${esc(r.item?.name ?? "One item")} is longer than every carton here. Ship it on its own or in a custom box.`;
    notice.style.display = "flex";
    viewer.show([]);
    setSteps(0, 0);
    return;
  }
  notice.style.display = "none";
  const proof = $("#proof");
  if (ships.length > 1) {
    const weight = ships.reduce((a, x) => a + x.stats.weight, 0);
    const itemVol = ships.reduce((a, x) => a + x.stats.itemVolume, 0), boxVol = ships.reduce((a, x) => a + x.stats.cartonVolume, 0);
    $("#ship-label").textContent = `Ship in ${ships.length} cartons`;
    title.textContent = ships.map((x) => x.carton.name).join(" + ");
    title.classList.add("small");
    metrics(billedOf(r), itemVol / boxVol, 1 - itemVol / boxVol);
    $("#result-sub").textContent = `${fmt(weight)} lb of goods in total.`;
    proof.className = "proof";
    proof.textContent = weight > MAX_WEIGHT ? `The order weighs more than the ${MAX_WEIGHT} lb a single carton can hold.` : "No single carton holds every item.";
  } else {
    const s = r.stats;
    $("#ship-label").textContent = "Ship in";
    title.innerHTML = r.carton.name.split(" × ").join('<span class="x">×</span>');
    title.setAttribute("aria-label", r.carton.name.replace(/ × /g, " by "));
    title.classList.remove("small");
    metrics(s.billable, s.fill, 1 - s.fill);
    $("#result-sub").textContent = `${fmt(s.weight)} lb${r.protection ? " packed" : " of goods"}. Center of gravity ${pct(s.offCenter)} off-center, ${pct(s.cogHeight)} up.`;
    if (r.floor && r.floor.name === r.carton.name) {
      proof.className = "proof best";
      proof.textContent = "✓ Smallest possible: every smaller carton fails a size, volume or weight check.";
    } else {
      proof.className = "proof";
      const missed = r.tried.filter((t) => !t.proven).length;
      const who = state.strategy === "search" ? "Search" : "This strategy";
      proof.textContent = r.floor
        ? `Nothing smaller than ${r.floor.name} can work. ${who} couldn't fit the order in ${missed > 1 ? `the ${missed} sizes from ${r.floor.name} up` : r.floor.name}, so it may not be the best possible.`
        : "";
    }
  }
  viewer.show(ships.map((x) => ({ carton: x.carton, placed: x.placed, cog: x.stats.cog, protection: r.protection })), { animate });
}

function setSteps(n, max) {
  const range = $("#steps");
  range.max = max;
  range.value = n;
  range.disabled = max === 0;
  $("#step-label").textContent = max ? `${n} of ${max}` : "";
}

$("#steps").addEventListener("input", (e) => { state.playing++; caption(null); viewer.stop(); viewer.showCount(+e.target.value); });

/* ---------- Drop test ---------- */

const drop = { result: null, run: "prot" };

// The simulation needs only geometry, weight and each item's cushion and rating.
const strip = (placed) => placed.map(({ uid, line, name, x, y, z, l, w, h, weight, fragile, cls, wrap, omega, rating, cushion }) =>
  ({ uid, line, name, x, y, z, l, w, h, weight, fragile, cls, wrap, omega, rating, cushion }));

// One worker runs every physics job: { key, carton, placed, opts, seed? } -> results by key.
let dropWorker = null, jobId = 0;
function physics(runs, onDone, onFail) {
  const id = ++jobId;
  const fail = (msg) => { clearTimeout(timer); dropWorker?.terminate(); dropWorker = null; onFail(msg); };
  // If the physics engine can't load (offline, or blocked by an extension), say so rather than hang.
  const timer = setTimeout(() => fail("The simulation is taking too long to start. Its physics engine loads from cdn.jsdelivr.net: check your connection or any content blocker, then try again."), 30000);
  try {
    dropWorker ??= new Worker(new URL("./drop-worker.js?v=3.6.0", import.meta.url), { type: "module" });
  } catch {
    fail("This browser can't run the simulation. Try a current version of Chrome, Edge, Firefox or Safari.");
    return;
  }
  dropWorker.onerror = (e) => { e.preventDefault?.(); fail("The simulation couldn't load its physics engine from cdn.jsdelivr.net. Check your connection or any content blocker, then try again."); };
  dropWorker.onmessage = ({ data }) => {
    if (data.id !== id) return;
    clearTimeout(timer);
    if (data.error) { fail(`The simulation hit an error: ${esc(data.error)}`); return; }
    onDone(data.results);
  };
  dropWorker.postMessage({ id, runs });
}

function runDrop() {
  // The packing in use against a comparison: bare, or full protection when the packing in use is bare.
  const mine = chosen(), other = mine === "bare" ? "protected" : "bare";
  const packs = { bare: packOption(state.lines, mine === "bare" ? "bare" : other), prot: packOption(state.lines, mine === "bare" ? other : mine) };
  if (!packs.bare.carton || !packs.prot.carton) return;
  const run = ++state.playing;
  $("#drop").disabled = true;
  caption("Running the drop test…");
  const fail = (msg) => { caption(msg); $("#drop").disabled = false; };
  // Bare items keep their real fragility ratings; they just have nothing cushioning them.
  const rate = (placed) => placed.map((p) => ({ ...p, cls: classOf(state.lines[p.line]), rating: CLASSES[classOf(state.lines[p.line])].rating }));
  const jobs = Object.entries(packs).map(([key, r]) => { const d = dropInput(r); return { key, carton: d.carton, placed: strip(rate(d.placed)), opts: d.opts }; });
  physics(jobs, (results) => {
    if (run !== state.playing) { $("#drop").disabled = false; return; }
    $("#drop").disabled = false;
    drop.result = {};
    for (const [key, r] of Object.entries(packs)) drop.result[key] = { ...results[key], carton: r.carton, placed: r.placed, stats: r.stats, protection: r.protection, label: OPTIONS[r.protection.option].label };
    renderDrop();
    playDrop(run);
  }, fail);
}

function renderDrop() {
  const { bare, prot } = drop.result;
  $("#drop-card").hidden = false;
  $("#th-bare").textContent = `Bare, ${bare.carton.name}`;
  $("#th-prot").textContent = `${prot.label}, ${prot.carton.name}`;
  $("#drop-mode button[data-run=prot]").textContent = prot.label;
  const status = (i) => `<span class="${i.damaged ? "broke" : "ok"}">${Math.round(i.peakG)} G ${i.damaged ? "✗ damaged" : "✓"}</span>`;
  $("#drop-table").innerHTML = bare.items.map((b) => {
    const f = prot.items.find((x) => x.uid === b.uid) ?? prot.items.find((x) => x.line === b.line);
    const cls = CLASSES[b.cls] ?? CLASSES.sturdy;
    return `<tr><td><span class="swatch" style="display:inline-block;margin-right:8px;background:var(--s${(b.line % 8) + 1})"></span>${esc(b.name)}</td>
      <td class="r">${cls.label}, ${b.rating} G</td><td class="r">${status(b)}</td><td class="r">${status(f)}${f.wrap ? `<br><small class="muted">${fmt(f.wrap)} in wrap</small>` : ""}</td></tr>`;
  }).join("");
  const say = (res) => (res.survived ? `<span class="ok">everything survives</span>` : `<span class="broke">${res.damaged} item${res.damaged > 1 ? "s are" : " is"} damaged</span>`);
  $("#drop-verdict").innerHTML = `Bare in a ${bare.carton.name}, ${say(bare)}. ${prot.label} in a ${prot.carton.name}, ${say(prot)}.`;
  const e = (r) => 1 - r.stats.fill;
  $("#drop-note").innerHTML =
    `Bare, the carton is ${pct(e(bare))} empty space; ${prot.label.toLowerCase()}, ${pct(e(prot))}. Wrap, lining and fill all count as empty space under the EU's 2030 rule. ` +
    (e(prot) > 0.5 && e(bare) <= 0.5 ? `That's the real tension: protecting breakables pushes parcels over the 50% limit, which is why molded inserts and right-sized protective cartons matter. ` : "") +
    `This is one fixed test sequence; the packaging decision above prices risk over randomized handling. ` +
    `The wrap, lining and fill you see are drawn to the planned thicknesses; the simulation models them as each item's cushion stiffness and as drag, not as individual bubbles.`;
  document.querySelectorAll("#drop-mode button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.run === drop.run));
}

async function playDrop(run = ++state.playing) {
  const d = drop.result[drop.run];
  const what = `, ${d.label.toLowerCase()} in a ${d.carton.name}`;
  viewer.hideHint();
  await viewer.playDrop(d.carton, d.placed, d, {
    protection: d.protection.option === "bare" ? null : d.protection,
    onPhase: (label) => { if (run === state.playing) caption(`<strong>${label}</strong>${what}`); },
  });
  if (run !== state.playing) return;
  caption(d.survived
    ? `<strong>Survived.</strong> Peak shock ${Math.round(Math.max(...d.items.map((i) => i.peakG)))} G.`
    : `<strong>${d.damaged} item${d.damaged > 1 ? "s" : ""} damaged</strong> (shown in red).${drop.run === "bare" ? ` Watch it ${drop.result.prot.label.toLowerCase()}.` : ""}`);
}

$("#drop").addEventListener("click", runDrop);
$("#drop-mode").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-run]");
  if (!b) return;
  drop.run = b.dataset.run;
  document.querySelectorAll("#drop-mode button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  if (drop.result) playDrop();
});
$("#replay").addEventListener("click", () => { state.playing++; caption(null); show(true); });

/* ---------- Search playback ---------- */

function caption(html, fraction) {
  const el = $("#caption");
  if (html == null) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.innerHTML = html + (fraction == null ? "" : `<span class="bar"><i style="width:${Math.round(fraction * 100)}%"></i></span>`);
}

// Keeps the story readable: every carton's first and last frame, and at most ~28 frames overall.
function framesOf(trace) {
  const keep = new Set();
  trace.forEach((e, i) => {
    if (i === 0 || trace[i - 1].carton !== e.carton || i === trace.length - 1 || trace[i + 1].carton !== e.carton) keep.add(i);
  });
  const step = Math.max(1, Math.ceil(trace.length / 28));
  trace.forEach((_, i) => { if (i % step === 0) keep.add(i); });
  return [...keep].sort((a, b) => a - b).map((i) => trace[i]);
}

$("#watch").addEventListener("click", async () => {
  const run = ++state.playing;
  const r = state.results.search;
  const still = () => run === state.playing;
  const proven = r.tried.filter((t) => t.proven).length;
  viewer.hideHint();
  const cartonByName = (name) => [...r.tried.map((t) => t.carton), r.carton].find((c) => c.name === name);
  if (proven) {
    viewer.snapshot(r.floor, []);
    caption(`Skipped <strong>${proven} smaller carton${proven > 1 ? "s" : ""}</strong> that can't work: too little room, or an item too long.`);
    await wait(reducedMotion ? 1400 : 1800);
    if (!still()) return;
  }
  for (const e of framesOf(r.trace)) {
    viewer.snapshot(cartonByName(e.carton), e.placed);
    const fits = e.fraction > 0.9999;
    const verb = e.how === "search" ? `searching, try ${e.iteration}` : e.how;
    caption(`<strong>${e.carton}</strong>, ${esc(verb)}: ${pct(e.fraction)} packed${fits ? ", everything fits" : ""}`, e.fraction);
    await wait(reducedMotion ? 900 : e.how === "search" ? 380 : 750);
    if (!still()) return;
  }
  caption(`<strong>${r.carton.name}</strong>: the smallest carton search could fill.`, 1);
  viewer.show([{ carton: r.carton, placed: r.placed, cog: r.stats.cog, protection: r.protection }], { animate: true, keepView: false });
  await wait(3500);
  if (still()) caption(null);
});

update();
loadRiskModel().then((m) => { state.model = m; repack(); }).catch(() => { state.model = false; renderDecision(); renderPlan(); });
