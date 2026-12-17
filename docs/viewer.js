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
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.prepend(renderer.domElement);
  const world = new THREE.Scene();
  // Near plane at 1 inch keeps depth precise enough that floor tape doesn't flicker into the floor.
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 2500);
  const sky = new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.62);
  world.add(sky);
  const sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.radius = 4;
  world.add(sun, sun.target);

  // The warehouse floor: concrete that fades into the page, shared by every view.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: new THREE.Color(css("--floor-3d")) }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.05;
  floor.receiveShadow = true;
  world.add(floor);
  function themeWorld() {
    floor.material.color = new THREE.Color(css("--floor-3d"));
    world.fog = new THREE.Fog(new THREE.Color(css("--fog")), 60, 260);
  }
  themeWorld();

  // Light and shadow sized to what's on stage.
  function lightFor(span) {
    sun.position.set(-span * 1.2, span * 2.6, span * 1.6);
    sun.target.position.set(0, 0, 0);
    const c = sun.shadow.camera, r = span * 1.6;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 0.1; c.far = span * 8;
    c.updateProjectionMatrix();
    world.fog.near = span * 9;
    world.fog.far = span * 30;
  }

  // Corrugated kraft board: a small canvas texture with flute lines, made once.
  const kraftTexture = (() => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const g = cv.getContext("2d");
    g.fillStyle = "#c9955a";
    g.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 4) {
      g.fillStyle = x % 8 ? "rgba(255,240,215,.05)" : "rgba(90,55,20,.05)";
      g.fillRect(x, 0, 2, 128);
    }
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? "70,40,10" : "255,235,200"},.06)`;
      g.fillRect(Math.random() * 128, Math.random() * 128, 1, 1);
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
    return t;
  })();

  // Safety-yellow floor marking: a taped rectangle around a carton's footprint.
  function stagingTape(l, w) {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(css("--safety")) });
    const pad = Math.max(l, w) * 0.18, band = Math.max(0.35, Math.max(l, w) * 0.035);
    const L = l + pad * 2, W = w + pad * 2;
    for (const [sx, sz, px, pz] of [[L, band, 0, -W / 2], [L, band, 0, W / 2], [band, W, -L / 2, 0], [band, W, L / 2, 0]]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(px, 0.03, pz);
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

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
    const walls = new THREE.Mesh(box, new THREE.MeshLambertMaterial({ map: kraftTexture, transparent: true, opacity: 0.5, side: THREE.BackSide, depthWrite: false }));
    walls.receiveShadow = true;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: kraft }));
    walls.position.y = edges.position.y = c.h / 2;
    // A shadow-only shell, so the carton casts a soft shadow on the floor without hiding what's inside.
    const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    shell.position.y = c.h / 2;
    shell.castShadow = true;
    g.add(walls, edges, shell);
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
    mesh.castShadow = true;
    mesh.receiveShadow = true;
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
      g.add(stagingTape(c.l, c.w));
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
      view.dist = span * (shipments.length > 1 ? 3.2 : 4.1);
      view.target.set(0, maxH * 0.42, 0);
    }
    lightFor(span);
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
    scene.add(stagingTape(span * 1.4, span * 1.4));
    lightFor(span * 1.5);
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
    view.dist = span * 4.4;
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
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { themeWorld(); if (last) show(last, { keepView: true }); else draw(); });

  return { show, snapshot, play, stop, showCount, playDrop, count: () => meshes.length, hideHint: () => (hint.style.opacity = 0) };
}
