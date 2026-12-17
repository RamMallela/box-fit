// 3D carton viewer shared by both pages. Needs three.js (r128) loaded as a global.
//
//   const v = createViewer(hostElement, { label: (item) => "text for the hover tip" });
//   v.show([{ carton, placed }], { animate: true, cog: stats.cog });  // one or more cartons side by side
//   v.snapshot(carton, placed);                                       // static frame, used for search playback

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const itemColor = (line) => css(`--s${(line % 8) + 1}`);

export function createViewer(host, { label = (it) => it.name, onStep } = {}) {
  const THREE = window.THREE;
  const tip = Object.assign(document.createElement("div"), { className: "tip" });
  const hint = Object.assign(document.createElement("div"), { className: "hint", textContent: matchMedia("(pointer: coarse)").matches ? "Drag to turn · pinch to zoom" : "Drag to turn · scroll to zoom" });
  host.append(tip, hint);
  if (!THREE) {
    const notice = Object.assign(document.createElement("div"), { className: "notice" });
    notice.style.display = "flex";
    notice.innerHTML = "<p>The 3D view couldn't load. Check your connection and refresh; every number on the page still works.</p>";
    host.append(notice);
    const noop = () => {};
    return { show: noop, snapshot: noop, play: noop, stop: noop, showCount: noop, playDrop: () => Promise.resolve(), count: () => 0, hideHint: noop };
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.prepend(renderer.domElement);
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
  world.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.85));
  const sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.position.set(-1, 2, 1.4);
  world.add(sun);

  const view = { theta: -0.75, phi: 1.0, dist: 40, target: new THREE.Vector3(), span: 12 };
  let groups = [], meshes = [], last = null;
  const geoCache = new Map();

  function frame() {
    const { theta, phi, dist, target } = view;
    camera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), target.y + dist * Math.cos(phi), target.z + dist * Math.sin(phi) * Math.cos(theta));
    camera.lookAt(target);
  }
  let queued = false;
  function draw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; frame(); renderer.render(world, camera); });
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(host);

  function clear() {
    for (const g of groups) world.remove(g);
    groups = [];
    meshes = [];
  }

  function cartonGroup(c) {
    const kraft = new THREE.Color(css("--kraft"));
    const g = new THREE.Group();
    const box = new THREE.BoxGeometry(c.l, c.h, c.w);
    // Inner faces only: from outside you see the far walls and floor, never a wall in the way.
    const walls = new THREE.Mesh(box, new THREE.MeshLambertMaterial({ color: kraft, transparent: true, opacity: 0.16, side: THREE.BackSide, depthWrite: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: kraft }));
    walls.position.y = edges.position.y = c.h / 2;
    g.add(walls, edges);
    return g;
  }

  function itemMesh(p, c) {
    const key = `${p.l},${p.h},${p.w}`;
    if (!geoCache.has(key)) {
      const g = new THREE.BoxGeometry(p.l, p.h, p.w);
      geoCache.set(key, { g, e: new THREE.EdgesGeometry(g) });
      if (geoCache.size > 400) geoCache.delete(geoCache.keys().next().value);
    }
    const { g, e } = geoCache.get(key);
    const color = new THREE.Color(itemColor(p.line ?? 0));
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color }));
    mesh.add(new THREE.LineSegments(e, new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(0.55) })));
    mesh.userData = { item: p, rest: new THREE.Vector3(p.x + p.l / 2 - c.l / 2, p.z + p.h / 2, p.y + p.w / 2 - c.w / 2) };
    mesh.position.copy(mesh.userData.rest);
    return mesh;
  }

  function cogMarker(c, cog) {
    const g = new THREE.Group();
    const ink = new THREE.Color(css("--ink"));
    const r = Math.max(c.l, c.w, c.h) * 0.022;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: ink, depthTest: false, transparent: true }));
    ball.renderOrder = 10;
    const x = cog.x - c.l / 2, z = cog.y - c.w / 2;
    ball.position.set(x, cog.z, z);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0, z), new THREE.Vector3(x, cog.z, z)]),
      new THREE.LineDashedMaterial({ color: ink, dashSize: r, gapSize: r * 0.8, depthTest: false, transparent: true }));
    line.computeLineDistances();
    line.renderOrder = 10;
    g.add(ball, line);
    g.visible = false;
    return g;
  }

  /** Shows one or more packed cartons side by side. shipments: [{ carton, placed, cog? }] */
  function show(shipments, { animate = false, keepView = false } = {}) {
    stop();
    clear();
    last = shipments;
    if (!shipments.length) { draw(); return; }
    const gap = 4;
    const width = shipments.reduce((s, x) => s + x.carton.l, 0) + gap * (shipments.length - 1);
    let x = -width / 2;
    let maxH = 0, maxW = 0;
    for (const { carton: c, placed, cog } of shipments) {
      const g = cartonGroup(c);
      g.position.x = x + c.l / 2;
      for (const p of placed) {
        const m = itemMesh(p, c);
        m.visible = false;
        g.add(m);
        meshes.push(m);
      }
      if (cog) { g.userData.cog = cogMarker(c, cog); g.add(g.userData.cog); }
      world.add(g);
      groups.push(g);
      x += c.l + gap;
      maxH = Math.max(maxH, c.h);
      maxW = Math.max(maxW, c.w);
    }
    const span = Math.max(width, maxW, maxH);
    if (!keepView || Math.abs(span - view.span) > 0.01) {
      view.span = span;
      view.dist = span * (shipments.length > 1 ? 2.2 : 2.7);
      view.target.set(0, maxH * 0.42, 0);
    }
    if (animate && !reducedMotion) play();
    else showCount(meshes.length);
  }

  /** A single static frame: used to play back the search. */
  function snapshot(carton, placed) {
    show([{ carton, placed }], { keepView: true });
  }

  function showCount(n) {
    meshes.forEach((m, i) => { m.visible = i < n; m.position.copy(m.userData.rest); });
    for (const g of groups) if (g.userData.cog) g.userData.cog.visible = n === meshes.length;
    onStep?.(n, meshes.length);
    draw();
  }

  let anim = null;
  function play() {
    if (!meshes.length) return;
    stop();
    if (reducedMotion) { showCount(meshes.length); return; }
    const start = performance.now(), gap = Math.min(170, 2400 / meshes.length), fall = 320;
    const lift = Math.max(...last.map((s) => s.carton.h)) * 1.1;
    for (const g of groups) if (g.userData.cog) g.userData.cog.visible = false;
    const tick = (now) => {
      const t = now - start;
      let shown = 0;
      meshes.forEach((m, i) => {
        const local = (t - i * gap) / fall;
        if (local <= 0) { m.visible = false; return; }
        m.visible = true;
        shown++;
        const ease = 1 - Math.pow(1 - Math.min(1, local), 3);
        m.position.copy(m.userData.rest);
        m.position.y += (1 - ease) * lift;
      });
      onStep?.(shown, meshes.length);
      draw();
      if (t < (meshes.length - 1) * gap + fall) anim = requestAnimationFrame(tick);
      else { anim = null; showCount(meshes.length); }
    };
    anim = requestAnimationFrame(tick);
  }
  function stop() { if (anim) cancelAnimationFrame(anim); anim = null; }

  /**
   * Plays back a drop test: the carton and items move as recorded by the physics simulation.
   * result: from runDropTest. Calls onPhase(label) as phases change; resolves when done.
   */
  function playDrop(carton, placed, result, { speed = 0.6, onPhase } = {}) {
    stop();
    clear();
    last = null;
    const scene = new THREE.Group();
    const span = Math.max(carton.l, carton.w, carton.h);
    const grid = new THREE.GridHelper(span * 6, 24, new THREE.Color(css("--rule")), new THREE.Color(css("--rule")));
    scene.add(grid);
    const box = cartonGroup(carton);
    box.children.forEach((c) => (c.position.y -= carton.h / 2)); // center the carton on its body origin
    scene.add(box);
    const byUid = new Map(placed.map((p) => [p.uid, p]));
    const items = result.items.map((r) => {
      const p = byUid.get(r.uid);
      const m = itemMesh({ ...p, x: 0, y: 0, z: 0 }, { l: p.l, w: p.w, h: p.h });
      m.position.set(0, 0, 0);
      scene.add(m);
      meshes.push(m);
      return m;
    });
    world.add(scene);
    groups.push(scene);
    view.span = span * 1.6;
    view.dist = span * 3.4;
    view.target.set(0, span * 0.5, 0);

    const frames = result.frames;
    const apply = (f) => {
      box.position.set(f.c[0], f.c[1], f.c[2]);
      box.quaternion.set(f.c[3], f.c[4], f.c[5], f.c[6]);
      f.it.forEach((q, k) => { items[k].position.set(q[0], q[1], q[2]); items[k].quaternion.set(q[3], q[4], q[5], q[6]); });
      view.target.set(f.c[0], Math.max(f.c[1], span * 0.4), f.c[2]);
      draw();
    };
    const markDamage = () => {
      result.items.forEach((r, k) => {
        if (!r.damaged) return;
        items[k].material = items[k].material.clone();
        items[k].material.color = new THREE.Color(css("--bad"));
      });
      draw();
    };
    return new Promise((resolve) => {
      if (reducedMotion) { apply(frames[frames.length - 1]); markDamage(); resolve(); return; }
      const start = performance.now();
      let phase = -1;
      const tick = (now) => {
        const t = ((now - start) / 1000) * speed;
        let i = frames.findIndex((f) => f.t >= t);
        if (i < 0) i = frames.length - 1;
        const f = frames[i];
        if (f.phase !== phase) { phase = f.phase; onPhase?.(result.phases[phase].label, phase); }
        apply(f);
        if (i < frames.length - 1) anim = requestAnimationFrame(tick);
        else { anim = null; markDamage(); resolve(); }
      };
      anim = requestAnimationFrame(tick);
    });
  }

  // Turning and zooming: drag with one pointer, pinch with two, scroll, or arrow keys.
  const pointers = new Map();
  let pinch = 0;
  host.addEventListener("pointerdown", (e) => {
    host.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    hint.style.opacity = 0;
  });
  host.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) { hover(e); return; }
    tip.style.opacity = 0;
    if (pointers.size === 1) {
      view.theta -= (e.clientX - prev.x) * 0.008;
      view.phi = Math.min(1.5, Math.max(0.15, view.phi - (e.clientY - prev.y) * 0.008));
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom(pinch / d);
      pinch = d;
    }
    draw();
  });
  const release = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = 0; };
  host.addEventListener("pointerup", release);
  host.addEventListener("pointercancel", release);
  host.addEventListener("pointerleave", () => (tip.style.opacity = 0));
  host.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  function zoom(f) {
    view.dist = Math.min(view.span * 6, Math.max(view.span * 1.2, view.dist * f));
    draw();
  }
  host.tabIndex = 0;
  host.addEventListener("keydown", (e) => {
    const step = 0.12;
    if (e.key === "ArrowLeft") view.theta += step;
    else if (e.key === "ArrowRight") view.theta -= step;
    else if (e.key === "ArrowUp") view.phi = Math.max(0.15, view.phi - step);
    else if (e.key === "ArrowDown") view.phi = Math.min(1.5, view.phi + step);
    else if (e.key === "+" || e.key === "=") zoom(0.9);
    else if (e.key === "-") zoom(1.1);
    else return;
    e.preventDefault();
    draw();
  });

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function hover(e) {
    const r = host.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(meshes.filter((m) => m.visible), false)[0];
    if (!hit) { tip.style.opacity = 0; return; }
    tip.textContent = label(hit.object.userData.item);
    tip.style.left = `${e.clientX - r.left}px`;
    tip.style.top = `${e.clientY - r.top}px`;
    tip.style.opacity = 1;
  }

  // Recolor if the system theme flips.
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => last && show(last, { keepView: true }));

  return { show, snapshot, play, stop, showCount, playDrop, count: () => meshes.length, hideHint: () => (hint.style.opacity = 0) };
}
