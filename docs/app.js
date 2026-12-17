import { chooseCarton, STRATEGIES, vol, MAX_WEIGHT } from "./packer.js?v=3.0.0";
import { ORDERS } from "./orders.js?v=3.0.0";
import { createViewer } from "./viewer.js?v=3.0.0";
import { FRAGILITY } from "./droptest.js?v=3.0.0";

const $ = (s) => document.querySelector(s);
const fmt = (n) => (Math.round(n * 100) / 100).toString();
const pct = (x) => `${Math.round(x * 100)}%`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const state = { preset: 0, lines: structuredClone(ORDERS[0].lines), strategy: "search", results: {}, playing: 0 };

const viewer = createViewer($("#viewer"), {
  label: (it) => {
    const l = state.lines[it.line];
    if (!l) return it.name;
    const tags = [l.upright && "this side up", l.fragile && "fragile"].filter(Boolean).join(", ");
    return `${l.name}: ${fmt(l.l)} × ${fmt(l.w)} × ${fmt(l.h)} in, ${fmt(l.weight)} lb${tags ? `, ${tags}` : ""}`;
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
      <span class="name">${esc(l.name)}${l.upright ? `<span class="tag">This side up</span>` : ""}${l.fragile ? `<span class="tag fragile">Fragile</span>` : ""}</span>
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
  state.lines.push({ name, l, w, h, weight, qty: 1, upright: f.get("upright") === "on", fragile: f.get("fragile") === "on" });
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

function update() {
  state.playing++;
  renderPresets();
  renderItems();
  for (const s of Object.keys(STRATEGIES)) {
    const trace = [];
    const r = chooseCarton(state.lines, s, undefined, { trace });
    state.results[s] = { ...r, trace };
  }
  renderCompare();
  show(true);
}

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
  $("#drop").disabled = !r.carton;
  $("#drop").title = r.carton ? "" : "The drop test runs on single-carton orders";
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
    $("#result-sub").textContent = `${fmt(s.weight)} lb of goods. Center of gravity ${pct(s.offCenter)} off-center, ${pct(s.cogHeight)} up.`;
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
  viewer.show(ships.map((x) => ({ carton: x.carton, placed: x.placed, cog: x.stats.cog })), { animate });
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

let dropWorker = null, dropId = 0;
const drop = { result: null, fill: false };

function runDrop() {
  const r = state.results[state.strategy];
  if (!r.carton) return;
  const run = ++state.playing;
  const id = ++dropId;
  $("#drop").disabled = true;
  caption("Running the drop test…");
  const fail = (msg) => {
    clearTimeout(timer);
    caption(msg);
    $("#drop").disabled = false;
    dropWorker?.terminate();
    dropWorker = null;
  };
  // If the physics engine can't load (offline, or blocked by an extension), say so rather than hang.
  const timer = setTimeout(() => fail("The drop test is taking too long to start. Its physics engine loads from cdn.jsdelivr.net: check your connection or any content blocker, then try again."), 20000);
  try {
    dropWorker ??= new Worker(new URL("./drop-worker.js?v=3.0.0", import.meta.url), { type: "module" });
  } catch {
    fail("This browser can't run the drop test. Try a current version of Chrome, Edge, Firefox or Safari.");
    return;
  }
  dropWorker.onerror = (e) => { e.preventDefault?.(); fail("The drop test couldn't load its physics engine from cdn.jsdelivr.net. Check your connection or any content blocker, then try again."); };
  dropWorker.onmessage = ({ data }) => {
    if (data.id !== dropId || run !== state.playing) return;
    clearTimeout(timer);
    $("#drop").disabled = false;
    if (data.error) { fail(`The drop test hit an error: ${esc(data.error)}`); return; }
    drop.result = { ...data, carton: r.carton, placed: r.placed };
    renderDrop();
    playDrop(run);
  };
  // Strip the packing down to what the simulation needs.
  const placed = r.placed.map(({ uid, line, name, x, y, z, l, w, h, weight, fragile }) => ({ uid, line, name, x, y, z, l, w, h, weight, fragile }));
  dropWorker.postMessage({ id, carton: { l: r.carton.l, w: r.carton.w, h: r.carton.h, name: r.carton.name }, placed });
}

function renderDrop() {
  const { bare, fill } = drop.result;
  $("#drop-card").hidden = false;
  const status = (i) => `<span class="${i.damaged ? "broke" : "ok"}">${Math.round(i.peakG)} G ${i.damaged ? "✗ breaks" : "✓"}</span>`;
  $("#drop-table").innerHTML = bare.items.map((b, k) => {
    const f = fill.items[k];
    return `<tr><td><span class="swatch" style="display:inline-block;margin-right:8px;background:var(--s${(b.line % 8) + 1})"></span>${esc(b.name)}${b.fragile ? `<span class="tag fragile">Fragile</span>` : ""}</td>
      <td class="r">${b.rating} G</td><td class="r">${status(b)}</td><td class="r">${status(f)}</td></tr>`;
  }).join("");
  const say = (res) => (res.survived ? `<span class="ok">everything survives</span>` : `<span class="broke">${res.damaged} item${res.damaged > 1 ? "s" : ""} break${res.damaged > 1 ? "" : "s"}</span>`);
  $("#drop-verdict").innerHTML = `Without void fill, ${say(bare)}. With air pillows, ${say(fill)}.`;
  const empty = bare.emptyShare;
  $("#drop-note").innerHTML = `This carton is ${pct(empty)} empty space. ` +
    (empty > 0.5
      ? `That's over the 50% limit the EU's packaging regulation sets for e-commerce parcels from 2030, and air pillows count as empty space, so they don't help with that limit.`
      : `That's within the 50% limit the EU's packaging regulation sets for e-commerce parcels from 2030.`) +
    (fill.cushioning < 0.999 ? ` Air pillows reach ${pct(fill.cushioning)} of their full effect here, because they need about 40% empty space to work.` : "") +
    ` Ratings are typical fragility levels: ${FRAGILITY.fragile} G for fragile items, ${FRAGILITY.normal} G for everyday packaged goods.`;
}

async function playDrop(run = ++state.playing) {
  const d = drop.result;
  const res = drop.fill ? d.fill : d.bare;
  viewer.hideHint();
  await viewer.playDrop(d.carton, d.placed, res, {
    onPhase: (label) => { if (run === state.playing) caption(`<strong>${label}</strong>${drop.fill ? ", with air pillows" : ", no void fill"}`); },
  });
  if (run !== state.playing) return;
  caption(res.survived
    ? `<strong>Survived.</strong> Peak shock ${Math.round(Math.max(...res.items.map((i) => i.peakG)))} G.`
    : `<strong>${res.damaged} item${res.damaged > 1 ? "s" : ""} broke</strong> (shown in red). Try it with air pillows.`);
}

$("#drop").addEventListener("click", runDrop);
$("#drop-mode").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-fill]");
  if (!b) return;
  drop.fill = b.dataset.fill === "1";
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
  viewer.show([{ carton: r.carton, placed: r.placed, cog: r.stats.cog }], { animate: true, keepView: false });
  await wait(3500);
  if (still()) caption(null);
});

update();
