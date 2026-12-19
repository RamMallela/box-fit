import { BIN, CONVEYOR, HEURISTICS, candidates, place, newState, utilization, sequence, createPolicy } from "./robot.js?v=3.6.0";
import { createViewer } from "./viewer.js?v=3.6.0";

const $ = (s) => document.querySelector(s);
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const viewer = createViewer($("#viewer"), {
  label: (it) => `${it.name}: ${it.l} × ${it.w} × ${it.h} in${it.fragile ? ", fragile" : ""}${it.upright ? ", this side up" : ""}`,
});

// ?seed=123 replays a particular conveyor, so a run can be shared.
const urlSeed = +new URLSearchParams(location.search).get("seed");
const state = { mode: "watch", vs: "bestfit", speed: 1, seed: urlSeed > 0 ? urlSeed : 1 + Math.floor(Math.random() * 1e6), run: 0, policy: null, report: null, playing: false };

/* ---------- Model ---------- */

async function loadPolicy() {
  try {
    const res = await fetch(new URL("./model/robot-policy.json?v=3.6.0", import.meta.url));
    if (!res.ok) throw new Error(res.status);
    state.policy = createPolicy(await res.json());
  } catch {
    state.policy = { ...HEURISTICS.bestfit, label: "Best fit (the learned policy couldn't load)" };
  }
}

/* ---------- Shared display ---------- */

const dims = (it) => `${it.a} × ${it.b} × ${it.h} in${it.fragile ? ", fragile" : ""}`;
function showFeed(items, t, diverted) {
  const now = items[t], next = items[t + 1];
  $("#now-n").textContent = now ? now.name : "Done";
  $("#now-d").textContent = now ? dims(now) : "";
  $("#next-n").textContent = next ? next.name : "–";
  $("#next-d").textContent = next ? dims(next) : "";
  $("#f-step").textContent = `Item ${Math.min(t + 1, items.length)} of ${items.length}`;
  $("#f-div").textContent = diverted ? `${diverted} diverted` : "";
}
function showScores(a, b, aLabel, bLabel, divA = 0, divB = 0) {
  $("#a-label").textContent = aLabel;
  $("#b-label").textContent = bLabel;
  $("#a-fill").textContent = pct(utilization(a));
  $("#b-fill").textContent = pct(utilization(b));
  $("#a-sub").textContent = `${a.placed.length} packed, ${divA} diverted`;
  $("#b-sub").textContent = `${b.placed.length} packed, ${divB} diverted`;
}
/** What just happened to the current item in each carton. Each policy packs its own carton, so they can differ. */
function showEvent(which, item, c) {
  const el = $(which === "a" ? "#a-event" : "#b-event");
  if (!item) { el.textContent = ""; el.className = "e"; return; }
  el.textContent = c ? `${item.name}: packed` : `${item.name}: no legal spot left, diverted`;
  el.className = c ? "e" : "e out";
}
/** Items one side packed and the other had to divert. */
function differences(stepsA, stepsB, labelA, labelB) {
  const onlyA = [], onlyB = [];
  stepsA.forEach((a, t) => { const b = stepsB[t]; if (a && !b) onlyA.push(a.name); if (!a && b) onlyB.push(b.name); });
  const list = (xs) => { const u = [...new Set(xs)]; return u.slice(0, 3).join(", ") + (u.length > 3 ? `, and ${u.length - 3} more` : ""); };
  const parts = [];
  if (onlyA.length) parts.push(`${labelA} packed ${onlyA.length} item${onlyA.length > 1 ? "s" : ""} that ${labelB.toLowerCase()} had to divert (${list(onlyA)})`);
  if (onlyB.length) parts.push(`${labelB} packed ${onlyB.length} that ${labelA.toLowerCase()} diverted (${list(onlyB)})`);
  return parts.length ? ` ${parts.join("; ")}.` : "";
}
function caption(html) {
  const el = $("#caption");
  if (!html) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.innerHTML = html;
}
const asPlaced = (item, c) => ({ ...item, x: c.x, y: c.y, z: c.z, l: c.l, w: c.w, h: c.h, line: item.id });

/* ---------- Watch: the learned policy (with the robot) against a heuristic ---------- */

async function watch() {
  const run = ++state.run;
  const alive = () => run === state.run;
  state.playing = true;
  $("#go").textContent = "Stop";
  $("#done").hidden = true;
  const items = sequence(state.seed);
  const A = newState(), B = newState();
  const heur = HEURISTICS[state.vs];
  const cell = viewer.live([BIN, BIN], { robot: true, labels: [state.policy.label, heur.label] });
  let divA = 0, divB = 0;
  const stepsA = [], stepsB = [];
  showScores(A, B, state.policy.label, heur.label);
  showEvent("a", null); showEvent("b", null);
  caption(null);
  for (let t = 0; t < items.length && alive(); t++) {
    showFeed(items, t, divA);
    cell.queue(items.slice(t));
    const ca = candidates(A, items[t], items[t + 1] ?? null);
    const cb = candidates(B, items[t], items[t + 1] ?? null);
    const pa = ca.length ? ca[state.policy.pick(ca)] : null;
    const pb = cb.length ? cb[heur.pick(cb)] : null;
    const jobs = [];
    if (pa) { place(A, items[t], pa); jobs.push(cell.place(0, asPlaced(items[t], pa), { speed: state.speed })); }
    else { divA++; jobs.push(cell.divert({ speed: state.speed })); }
    if (pb) { place(B, items[t], pb); jobs.push(cell.place(1, asPlaced(items[t], pb), { speed: state.speed * 1.6 })); }
    else divB++;
    stepsA.push(pa ? items[t] : null); stepsB.push(pb ? items[t] : null);
    showEvent("a", items[t], pa); showEvent("b", items[t], pb);
    await Promise.all(jobs);
    if (!alive()) return;
    showScores(A, B, state.policy.label, heur.label, divA, divB);
    if (state.speed >= 12) await wait(10);
  }
  if (!alive()) return;
  showFeed(items, items.length, divA);
  state.playing = false;
  $("#go").textContent = "Replay";
  const d = utilization(A) - utilization(B);
  caption(`<strong>${state.policy.label}: ${pct(utilization(A))}</strong> against ${heur.label.toLowerCase()} ${pct(utilization(B))}` +
    (Math.abs(d) < 0.005 ? ", a tie on this conveyor." : d > 0 ? `, ${(d * 100).toFixed(0)} points fuller.` : `. The heuristic wins this one by ${(-d * 100).toFixed(0)} points; over 500 conveyors the learned policy averages higher.`) +
    differences(stepsA, stepsB, state.policy.label, heur.label));
}

/* ---------- Your turn: pack the same conveyor as the learned policy ---------- */

const game = { items: null, t: 0, you: null, ai: null, cell: null, rot: 0, cands: [], aiCands: null, hover: null, busy: false, div: 0, aiDiv: 0 };
const grid = $("#grid"), g2 = grid.getContext("2d");
const CELL = grid.width / BIN.l;
grid.height = Math.round(CELL * BIN.w);

function startGame() {
  const run = ++state.run;
  state.playing = true;
  $("#done").hidden = true;
  game.items = sequence(state.seed);
  game.t = 0; game.div = 0; game.aiDiv = 0; game.rot = 0; game.busy = false; game.hover = null;
  showEvent("a", null); showEvent("b", null);
  game.you = newState(); game.ai = newState();
  game.cell = viewer.live([BIN, BIN], { labels: ["You", state.policy.label] });
  game.run = run;
  caption("Your carton is on the left, the learned policy's on the right. Aim on the top view, then click.");
  nextTurn();
}

function heightColor(h) {
  // One hue, light to dark: taller stacks are lighter, like a depth image.
  const t = h / BIN.h;
  const stops = [[32, 38, 46], [47, 95, 143], [111, 168, 220], [216, 235, 251]];
  const s = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)));
  const f = t * (stops.length - 1) - s;
  const c = stops[s].map((v, i) => Math.round(v + (stops[s + 1][i] - v) * f));
  return `rgb(${c.join(",")})`;
}

function drawGrid() {
  const { height, fragileTop } = game.you;
  g2.clearRect(0, 0, grid.width, grid.height);
  for (let i = 0; i < BIN.l; i++) for (let j = 0; j < BIN.w; j++) {
    const h = height[i * BIN.w + j];
    g2.fillStyle = heightColor(h);
    g2.fillRect(i * CELL, j * CELL, CELL - 1, CELL - 1);
    if (fragileTop[i * BIN.w + j] && h > 0) { g2.fillStyle = "rgba(242,139,125,.55)"; g2.fillRect(i * CELL + CELL * 0.35, j * CELL + CELL * 0.35, CELL * 0.3, CELL * 0.3); }
  }
  const hv = game.hover;
  if (hv) {
    g2.lineWidth = 2;
    g2.strokeStyle = hv.ok ? "#4cc38a" : "#f0604d";
    g2.fillStyle = hv.ok ? "rgba(76,195,138,.28)" : "rgba(240,96,77,.25)";
    g2.fillRect(hv.x * CELL, hv.y * CELL, hv.l * CELL, hv.w * CELL);
    g2.strokeRect(hv.x * CELL + 1, hv.y * CELL + 1, hv.l * CELL - 2, hv.w * CELL - 2);
  }
}

function nextTurn() {
  const { items } = game;
  // Skip items with no legal spot for you; the AI plays its own carton in step.
  while (game.t < items.length) {
    const it = items[game.t];
    game.cands = candidates(game.you, it, items[game.t + 1] ?? null);
    if (game.cands.length) break;
    game.div++;
    showEvent("a", items[game.t], null);
    aiStep();
    game.t++;
  }
  showFeed(items, game.t, game.div);
  showScores(game.you, game.ai, "You", state.policy.label, game.div, game.aiDiv);
  if (game.t >= items.length) return finishGame();
  const it = items[game.t];
  if (it.a === it.b) game.rot = 0;
  $("#rotate").disabled = it.a === it.b;
  game.hover = null;
  $("#grid-msg").textContent = `${it.name}: ${dims(it)}. ${game.cands.length} legal spots.`;
  drawGrid();
}

function aiStep() {
  const it = game.items[game.t];
  const ca = candidates(game.ai, it, game.items[game.t + 1] ?? null);
  if (!ca.length) { game.aiDiv++; showEvent("b", it, null); return null; }
  const c = ca[state.policy.pick(ca)];
  showEvent("b", it, c);
  place(game.ai, it, c);
  return game.cell.place(1, asPlaced(it, c), { speed: 1.5 });
}

function aim(e) {
  if (state.mode !== "play" || !game.items || game.t >= game.items.length) return;
  const r = grid.getBoundingClientRect();
  const it = game.items[game.t];
  const l = game.rot ? it.b : it.a, w = game.rot ? it.a : it.b;
  const cx = ((e.clientX - r.left) / r.width) * BIN.l, cy = ((e.clientY - r.top) / r.height) * BIN.w;
  const x = Math.max(0, Math.min(BIN.l - l, Math.round(cx - l / 2))), y = Math.max(0, Math.min(BIN.w - w, Math.round(cy - w / 2)));
  const c = game.cands.find((k) => k.x === x && k.y === y && k.rot === game.rot);
  game.hover = { x, y, l, w, ok: !!c, c };
  let z = 0;
  for (let i = x; i < x + l; i++) for (let j = y; j < y + w; j++) z = Math.max(z, game.you.height[i * BIN.w + j]);
  $("#grid-msg").textContent = c
    ? `Lands at ${c.z} in, ${pct(c.f[2])} supported. Click to place.`
    : z + it.h > BIN.h ? "Too tall here: it would stick out of the carton." : "Not here: it needs 75% support, and nothing can go on a fragile item.";
  game.cell.ghost(0, { x, y, z, l, w, h: it.h }, !!c);
  drawGrid();
}

async function drop() {
  const hv = game.hover;
  if (state.mode !== "play" || game.busy || !hv?.c) return;
  game.busy = true;
  const it = game.items[game.t];
  place(game.you, it, hv.c);
  showEvent("a", it, hv.c);
  game.cell.ghost(0, null);
  const run = game.run;
  await Promise.all([game.cell.place(0, asPlaced(it, hv.c), { speed: 1.5 }), aiStep()]);
  if (run !== state.run) return;
  game.t++;
  game.busy = false;
  nextTurn();
}

function finishGame() {
  state.playing = false;
  game.cell.ghost(0, null);
  const you = utilization(game.you), ai = utilization(game.ai);
  const heur = state.report?.results;
  const bf = heur?.["Best fit"]?.mean;
  $("#done-h").textContent = you > ai + 0.004 ? `You beat it: ${pct(you)} to ${pct(ai)}.` : Math.abs(you - ai) <= 0.004 ? `A tie at ${pct(you)}.` : `The robot wins, ${pct(ai)} to ${pct(you)}.`;
  $("#done-p").textContent = `You packed ${game.you.placed.length} items and diverted ${game.div}; the learned policy packed ${game.ai.placed.length} and diverted ${game.aiDiv}, from the same ${game.items.length}-item conveyor.` +
    (bf ? ` For scale: over 500 conveyors, the best-fit heuristic averages ${pct(bf)} and the learned policy ${pct(heur["Learned policy (PPO)"].mean)}.` : "");
  $("#done").hidden = false;
  caption(null);
}

grid.addEventListener("pointermove", aim);
grid.addEventListener("pointerdown", (e) => { aim(e); drop(); });
grid.addEventListener("pointerleave", () => { game.hover = null; game.cell?.ghost(0, null); if (game.you) drawGrid(); });
const turn = () => {
  const it = game.items?.[game.t];
  if (!it || it.a === it.b) return;
  game.rot ^= 1;
  if (game.hover) { const r = grid.getBoundingClientRect(); aim({ clientX: r.left + ((game.hover.x + game.hover.w / 2) / BIN.l) * r.width, clientY: r.top + ((game.hover.y + game.hover.l / 2) / BIN.w) * r.height }); }
};
$("#rotate").addEventListener("click", turn);
addEventListener("keydown", (e) => { if (state.mode === "play" && (e.key === "r" || e.key === "R") && !e.target.closest("input,select,textarea")) turn(); });

/* ---------- Controls ---------- */

function setMode(m) {
  state.mode = m;
  document.querySelectorAll("#mode button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.m === m));
  $("#grid-card").hidden = m !== "play";
  $("#vs-row").hidden = m === "play";
  $("#speed").closest(".row").hidden = m === "play";
  $("#go").textContent = m === "play" ? "Restart" : "Start";
  state.run++;
  state.playing = false;
  if (m === "play") startGame(); else idleScene();
}
function idleScene() {
  const items = sequence(state.seed);
  const cell = viewer.live([BIN, BIN], { robot: true, labels: [state.policy.label, HEURISTICS[state.vs].label] });
  cell.queue(items);
  const A = newState(), B = newState();
  showScores(A, B, state.policy.label, HEURISTICS[state.vs].label);
  showEvent("a", null); showEvent("b", null);
  showFeed(items, 0, 0);
  caption("Press Start to watch the learned policy pack this conveyor against " + HEURISTICS[state.vs].label.toLowerCase() + ".");
}

$("#mode").addEventListener("click", (e) => { const b = e.target.closest("button[data-m]"); if (b && b.dataset.m !== state.mode) setMode(b.dataset.m); });
$("#speed").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  state.speed = +b.dataset.v;
  document.querySelectorAll("#speed button").forEach((x) => x.setAttribute("aria-pressed", x === b));
});
$("#vs").addEventListener("change", (e) => { state.vs = e.target.value; if (state.mode === "watch") { state.run++; state.playing = false; $("#go").textContent = "Start"; idleScene(); } });
$("#go").addEventListener("click", () => {
  if (state.mode === "play") return startGame();
  if (state.playing) { state.run++; state.playing = false; $("#go").textContent = "Start"; return; }
  watch();
});
$("#new").addEventListener("click", () => { state.seed = 1 + Math.floor(Math.random() * 1e6); setMode(state.mode); });
$("#again").addEventListener("click", () => { state.seed = 1 + Math.floor(Math.random() * 1e6); startGame(); });

/* ---------- Results and learning curve ---------- */

async function loadReport() {
  try {
    const res = await fetch(new URL("./model/robot-report.json?v=3.6.0", import.meta.url));
    state.report = await res.json();
  } catch { $("#res-table").innerHTML = `<tr><td colspan="4">Results couldn't load.</td></tr>`; return; }
  const r = state.report.results;
  const best = Math.max(...Object.values(r).map((x) => x.mean));
  $("#res-table").innerHTML = Object.entries(r).map(([k, v]) =>
    `<tr class="${v.mean === best ? "win" : ""}"><td>${esc(k)}</td><td class="r">${pct(v.mean, 1)}</td><td class="r">${pct(v.p10, 1)}</td><td class="r">${pct(v.p90, 1)}</td></tr>`).join("");
  const lp = r["Learned policy (PPO)"].mean, bf = r["Best fit"].mean;
  const gap = Math.abs(lp - bf) * 100;
  $("#res-note").textContent = `On average the learned policy fills the carton ${gap.toFixed(1)} points ${lp >= bf ? "fuller" : "emptier"} than best fit, and does better on ${pct(state.report.learned_beats_bestfit)} of individual conveyors. It trained for ${state.report.trained.minutes} minutes on two CPU cores, over ${state.report.trained.episodes.toLocaleString("en-US")} conveyors.`;
  drawCurve();
}

function drawCurve() {
  const h = state.report.history, r = state.report.results;
  const W = 560, H = 260, m = { l: 44, r: 16, t: 14, b: 34 };
  const xs = h.map((p) => p.episodes), ys = h.map((p) => p.val_fill);
  const lines = [["Best fit", r["Best fit"].mean], ["Lowest first", r["Lowest first"].mean]];
  const y0 = Math.min(...ys, ...lines.map((l) => l[1])) - 0.02, y1 = Math.max(...ys, ...lines.map((l) => l[1])) + 0.02;
  const X = (v) => m.l + ((v - xs[0]) / (xs[xs.length - 1] - xs[0])) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const ticks = [];
  for (let v = Math.ceil(y0 * 20) / 20; v <= y1; v += 0.05) ticks.push(v);
  const path = h.map((p, i) => `${i ? "L" : "M"}${X(p.episodes).toFixed(1)},${Y(p.val_fill).toFixed(1)}`).join("");
  $("#curve").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Validation fill rises from ${pct(ys[0])} to ${pct(Math.max(...ys))} over ${xs[xs.length - 1].toLocaleString("en-US")} training conveyors, passing best fit at ${pct(r["Best fit"].mean)}">
    ${ticks.map((v) => `<line class="ax" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke-width="0.6"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${pct(v)}</text>`).join("")}
    ${lines.map(([k, v]) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--muted)" stroke-dasharray="4 4"/><text x="${W - m.r}" y="${Y(v) - 5}" text-anchor="end">${k} ${pct(v, 1)}</text>`).join("")}
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>
    <text x="${(m.l + W - m.r) / 2}" y="${H - 6}" text-anchor="middle">Training conveyors</text>
    <text x="${m.l}" y="${H - m.b + 16}">0</text><text x="${W - m.r}" y="${H - m.b + 16}" text-anchor="end">${xs[xs.length - 1].toLocaleString("en-US")}</text>
  </svg>`;
}

await loadPolicy();
setMode("watch");
loadReport();
