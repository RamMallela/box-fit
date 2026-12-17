// 3D carton viewer shared by both pages. Needs three.js (r128) loaded as a global.
//
//   const v = createViewer(hostElement, { label: (item) => "text for the hover tip" });
//   v.show([{ carton, placed, cog }], { animate: true });  // one or more cartons side by side
//   v.snapshot(carton, placed);                            // static frame, used for search playback
//   v.playDrop(carton, placed, dropResult);                // plays back a recorded drop test
//
// The look aims at a product render rather than a diagram: physically based
// materials, filmic tone mapping, a warm key light and a cool rim light, printed
// packaging on every item, a corrugated carton with its flaps open, and a
// warehouse that fades into the dark behind it.

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const itemColor = (line) => css(`--s${(line % 8) + 1}`);

// Packaging stock an item is printed on, chosen by order line: white board, kraft, matte black, grey board.
const STOCKS = [
  { base: "#EEEDEA", ink: "#23262B", rough: 0.7 },
  { base: "#B98A57", ink: "#2A1D10", rough: 0.92 },
  { base: "#2A2D33", ink: "#F1F1EF", rough: 0.6 },
  { base: "#C9CCD0", ink: "#1E2126", rough: 0.75 },
];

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

  /* ---------- Renderer, camera, light ---------- */

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.prepend(renderer.domElement);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const world = new THREE.Scene();
  // Near plane at 1 inch keeps depth precise enough that floor markings don't flicker into the floor.
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 3000);

  world.add(new THREE.HemisphereLight(0xc4d6e8, 0x2a251f, 0.42));
  const key = new THREE.DirectionalLight(0xfff0db, 1.3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0x9cc0ff, 0.75);
  const fill = new THREE.DirectionalLight(0xffffff, 0.25);
  world.add(key, key.target, rim, fill);
  world.fog = new THREE.Fog(0x15181c, 100, 400);

  function lightFor(span) {
    key.position.set(-span * 1.4, span * 2.8, span * 1.9);
    key.target.position.set(0, 0, 0);
    rim.position.set(span * 2, span * 1.6, -span * 2.4);
    fill.position.set(span * 2, span * 0.6, span * 2);
    const c = key.shadow.camera, r = span * 1.7;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 0.5; c.far = span * 9;
    c.updateProjectionMatrix();
    world.fog.near = span * 5;
    world.fog.far = span * 16;
    racks.scale.setScalar(span);
  }

  const canvasTexture = (cv, repeat) => {
    const t = new THREE.CanvasTexture(cv);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = maxAniso;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
    return t;
  };
  const noise = (g, w, h, n, alpha, light = "255,255,255", dark = "0,0,0") => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? dark : light},${alpha})`;
      g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
    }
  };

  /* ---------- The warehouse ---------- */

  // Sealed concrete with saw-cut control joints.
  const concrete = (() => {
    const s = 512, cv = Object.assign(document.createElement("canvas"), { width: s, height: s }), g = cv.getContext("2d");
    g.fillStyle = "#45494e"; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = 30 + Math.random() * 120;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgba(${Math.random() < 0.5 ? "255,255,255" : "0,0,0"},0.05)`);
      grd.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grd; g.fillRect(0, 0, s, s);
    }
    noise(g, s, s, 9000, 0.05);
    g.strokeStyle = "rgba(20,22,25,.55)"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 1); g.lineTo(s, 1); g.moveTo(1, 0); g.lineTo(1, s); g.stroke();
    return canvasTexture(cv, 40);
  })();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.88, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.05;
  floor.receiveShadow = true;
  world.add(floor);

  // Pallet racking in the background, built at unit scale and sized to the scene.
  const racks = (() => {
    const g = new THREE.Group();
    const upright = new THREE.MeshStandardMaterial({ color: 0x24406b, roughness: 0.6, metalness: 0.3 });
    const beam = new THREE.MeshStandardMaterial({ color: 0xc8642a, roughness: 0.55, metalness: 0.3 });
    const board = new THREE.MeshStandardMaterial({ color: 0xa47a4c, roughness: 0.95 });
    const pallet = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.95 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    const addRow = (x0, z, count, rotY) => {
      const row = new THREE.Group();
      for (let bay = 0; bay <= count; bay++) {
        for (const dz of [0, 0.9]) {
          const u = new THREE.Mesh(box, upright);
          u.scale.set(0.07, 4.2, 0.07); u.position.set(bay * 2.4, 2.1, dz); row.add(u);
        }
        if (bay === count) break;
        for (let lv = 0; lv < 3; lv++) {
          const y = 0.15 + lv * 1.35;
          for (const dz of [0, 0.9]) {
            const b = new THREE.Mesh(box, beam);
            b.scale.set(2.4, 0.1, 0.06); b.position.set(bay * 2.4 + 1.2, y + 0.05, dz); row.add(b);
          }
          for (let p = 0; p < 2; p++) {
            if (Math.random() < 0.15) continue;
            const pl = new THREE.Mesh(box, pallet);
            pl.scale.set(1.0, 0.12, 0.85); pl.position.set(bay * 2.4 + 0.65 + p * 1.1, y + 0.16, 0.45); row.add(pl);
            const stack = 1 + Math.floor(Math.random() * 3);
            for (let k = 0; k < stack; k++) {
              const sz = 0.3 + Math.random() * 0.25;
              const c = new THREE.Mesh(box, board);
              c.scale.set(0.95, sz, 0.8); c.position.set(bay * 2.4 + 0.65 + p * 1.1, y + 0.22 + sz / 2 + k * 0.33, 0.45);
              if (c.position.y + sz / 2 < y + 1.3) row.add(c);
            }
          }
        }
      }
      row.position.set(x0, 0, z);
      row.rotation.y = rotY;
      g.add(row);
    };
    addRow(-8, -9, 8, 0);       // behind the stage
    addRow(11, 8, 7, Math.PI / 2); // along the right
    g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
    return g;
  })();
  world.add(racks);

  /* ---------- The carton ---------- */

  const kraft = (() => {
    const s = 256, cv = Object.assign(document.createElement("canvas"), { width: s, height: s }), g = cv.getContext("2d");
    g.fillStyle = "#b8895a"; g.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 6) {
      const grd = g.createLinearGradient(x, 0, x + 6, 0);
      grd.addColorStop(0, "rgba(255,235,205,.07)"); grd.addColorStop(0.5, "rgba(80,50,20,.06)"); grd.addColorStop(1, "rgba(255,235,205,.07)");
      g.fillStyle = grd; g.fillRect(x, 0, 6, s);
    }
    noise(g, s, s, 2500, 0.07, "255,240,210", "70,40,15");
    return canvasTexture(cv, 2);
  })();
  const kraftWall = new THREE.MeshStandardMaterial({ map: kraft, roughness: 0.95, side: THREE.BackSide });
  const kraftFlap = new THREE.MeshStandardMaterial({ map: kraft, roughness: 0.95, side: THREE.DoubleSide });
  const flaps = [];

  function cartonGroup(c) {
    const g = new THREE.Group();
    const box = new THREE.BoxGeometry(c.l, c.h, c.w);
    // Inner faces only: from outside you see the far walls and floor, as in a cutaway.
    const walls = new THREE.Mesh(box, kraftWall);
    walls.position.y = c.h / 2;
    walls.receiveShadow = true;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0xd9b07c, transparent: true, opacity: 0.55 }));
    edges.position.y = c.h / 2;
    // A shadow-only shell, so the carton casts a soft shadow without hiding what's inside.
    const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    shell.position.y = c.h / 2;
    shell.castShadow = true;
    g.add(walls, edges, shell);
    // Flaps, folded open past horizontal. Only the ones away from the camera are drawn.
    const flapDefs = [
      { len: c.l, depth: c.w / 2, pos: [0, c.h, -c.w / 2], axis: "x", sign: -1, normal: [0, 0, -1] },
      { len: c.l, depth: c.w / 2, pos: [0, c.h, c.w / 2], axis: "x", sign: 1, normal: [0, 0, 1] },
      { len: c.w, depth: c.l / 2 * 0.98, pos: [-c.l / 2, c.h, 0], axis: "z", sign: -1, normal: [-1, 0, 0] },
      { len: c.w, depth: c.l / 2 * 0.98, pos: [c.l / 2, c.h, 0], axis: "z", sign: 1, normal: [1, 0, 0] },
    ];
    for (const f of flapDefs) {
      const hinge = new THREE.Group();
      hinge.position.set(...f.pos);
      const geo = f.axis === "x" ? new THREE.PlaneGeometry(f.len, f.depth) : new THREE.PlaneGeometry(f.depth, f.len);
      const m = new THREE.Mesh(geo, kraftFlap);
      m.castShadow = true;
      m.receiveShadow = true;
      // Lay the flap flat, offset so its edge sits on the hinge, then tilt it up 38 degrees.
      m.rotation.x = -Math.PI / 2;
      if (f.axis === "x") m.position.z = f.sign * f.depth / 2; else m.position.x = f.sign * f.depth / 2;
      const open = (Math.PI / 180) * 38;
      // Tilt each flap up from horizontal, the way an opened carton's flaps stand.
      if (f.axis === "x") hinge.rotation.x = -f.sign * open; else hinge.rotation.z = f.sign * open;
      hinge.add(m);
      hinge.userData.normal = new THREE.Vector3(...f.normal);
      g.add(hinge);
      flaps.push(hinge);
    }
    return g;
  }

  // Worn safety-yellow floor marking around a carton's footprint.
  function stagingTape(l, w) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xc9a43a, roughness: 0.7, transparent: true, opacity: 0.85 });
    const pad = Math.max(l, w) * 0.22, band = Math.max(0.3, Math.max(l, w) * 0.022);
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

  /* ---------- Printed packaging ---------- */

  const faceCache = new Map();
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  function wrapText(g, text, maxW) {
    const words = text.split(" "), lines = [];
    let cur = "";
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  /** One printed face of a retail package. kind: "side" carries the brand band and markings; "top" is tape. */
  function faceTexture(item, wIn, hIn, kind) {
    const line = item.line ?? 0;
    const keyStr = `${line}|${item.name}|${item.fragile ? 1 : 0}|${item.upright ? 1 : 0}|${wIn.toFixed(2)}x${hIn.toFixed(2)}|${kind}`;
    if (faceCache.has(keyStr)) return faceCache.get(keyStr);
    const stock = STOCKS[line % STOCKS.length];
    const px = 48; // pixels per inch, capped below
    const W = Math.max(32, Math.min(512, Math.round(wIn * px))), H = Math.max(32, Math.min(512, Math.round(hIn * px)));
    const cv = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = cv.getContext("2d");
    g.fillStyle = stock.base; g.fillRect(0, 0, W, H);
    noise(g, W, H, (W * H) / 60, 0.035);
    if (kind === "top") {
      // Clear packing tape down the middle.
      g.fillStyle = "rgba(255,255,255,.13)";
      const t = Math.max(6, Math.min(W, H) * 0.22);
      if (W >= H) g.fillRect(0, H / 2 - t / 2, W, t); else g.fillRect(W / 2 - t / 2, 0, t, H);
    } else {
      const brand = itemColor(line);
      const bandH = Math.max(8, H * 0.3);
      g.fillStyle = brand;
      g.fillRect(0, H - bandH - H * 0.08, W, bandH);
      // Product name, printed in the band when there's room.
      const size = Math.min(bandH * 0.5, W / 7, 40);
      if (size >= 7) {
        g.fillStyle = lum(brand) > 0.55 ? "#1b1d21" : "#ffffff";
        g.font = `700 ${size}px Archivo, Helvetica, Arial, sans-serif`;
        g.textBaseline = "middle";
        const lines = wrapText(g, item.name.replace(/ \(boxed\)$/, ""), W * 0.86).slice(0, 2);
        const lh = size * 1.05, y0 = H - bandH / 2 - H * 0.08 - ((lines.length - 1) * lh) / 2;
        lines.forEach((t, i) => g.fillText(t, W * 0.07, y0 + i * lh));
      }
      // Fine print and a barcode-like strip, as on real cartons.
      g.fillStyle = stock.ink;
      g.globalAlpha = 0.28;
      for (let i = 0; i < 3 && H > 60; i++) g.fillRect(W * 0.07, H * 0.12 + i * H * 0.045, W * (0.25 + 0.2 * ((i * 7) % 3) / 2), Math.max(1, H * 0.012));
      g.globalAlpha = 1;
      // Handling marks.
      const mark = Math.min(W, H) * 0.16;
      if (item.fragile && mark >= 8) {
        g.strokeStyle = "#c22a1c"; g.lineWidth = Math.max(1.5, mark * 0.1);
        const x = W - mark * 1.4, y = H * 0.1;
        g.beginPath(); // a wine glass, the international fragile symbol
        g.moveTo(x, y); g.lineTo(x + mark * 0.8, y);
        g.quadraticCurveTo(x + mark * 0.8, y + mark * 0.7, x + mark * 0.4, y + mark * 0.75);
        g.quadraticCurveTo(x, y + mark * 0.7, x, y);
        g.moveTo(x + mark * 0.4, y + mark * 0.75); g.lineTo(x + mark * 0.4, y + mark * 1.2);
        g.moveTo(x + mark * 0.15, y + mark * 1.2); g.lineTo(x + mark * 0.65, y + mark * 1.2);
        g.stroke();
      }
      if (item.upright && mark >= 8) {
        g.strokeStyle = stock.ink; g.fillStyle = stock.ink; g.lineWidth = Math.max(1.5, mark * 0.1);
        const x = W - mark * (item.fragile ? 3 : 1.5), y = H * 0.1;
        for (const dx of [0, mark * 0.5]) { // two arrows: this side up
          g.beginPath(); g.moveTo(x + dx + mark * 0.15, y + mark * 1.2); g.lineTo(x + dx + mark * 0.15, y + mark * 0.35); g.stroke();
          g.beginPath(); g.moveTo(x + dx - mark * 0.05, y + mark * 0.45); g.lineTo(x + dx + mark * 0.15, y + mark * 0.1); g.lineTo(x + dx + mark * 0.35, y + mark * 0.45); g.fill();
        }
      }
    }
    // Slightly darker edges, as board picks up light unevenly.
    const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.12)");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    const tex = canvasTexture(cv);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: stock.rough, metalness: 0 });
    faceCache.set(keyStr, mat);
    if (faceCache.size > 600) faceCache.delete(faceCache.keys().next().value);
    return mat;
  }

  const geoCache = new Map();
  function itemMesh(p, c) {
    const k = `${p.l},${p.h},${p.w}`;
    if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(p.l, p.h, p.w));
    // Faces of BoxGeometry: +x, -x, +y, -y, +z, -z. Box axes: x = length, y = height, z = width.
    const side = (w, h) => faceTexture(p, w, h, "side");
    const mats = [side(p.w, p.h), side(p.w, p.h), faceTexture(p, p.l, p.w, "top"), faceTexture(p, p.l, p.w, "top"), side(p.l, p.h), side(p.l, p.h)];
    const mesh = new THREE.Mesh(geoCache.get(k), mats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { item: p, rest: new THREE.Vector3(p.x + p.l / 2 - c.l / 2, p.z + p.h / 2, p.y + p.w / 2 - c.w / 2) };
    mesh.position.copy(mesh.userData.rest);
    return mesh;
  }

  function cogMarker(c, cog) {
    const g = new THREE.Group();
    const r = Math.max(c.l, c.w, c.h) * 0.018;
    const mat = { color: 0xffffff, depthTest: false, transparent: true, opacity: 0.95 };
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), new THREE.MeshBasicMaterial(mat));
    ball.renderOrder = 10;
    const x = cog.x - c.l / 2, z = cog.y - c.w / 2;
    ball.position.set(x, cog.z, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.8, r * 2.2, 32), new THREE.MeshBasicMaterial({ ...mat, opacity: 0.6, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.06, z);
    ring.renderOrder = 10;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0, z), new THREE.Vector3(x, cog.z, z)]),
      new THREE.LineDashedMaterial({ ...mat, opacity: 0.7, dashSize: r, gapSize: r * 0.8 }));
    line.computeLineDistances();
    line.renderOrder = 10;
    g.add(ball, ring, line);
    g.visible = false;
    return g;
  }

  /* ---------- Camera, drawing, idle orbit ---------- */

  const view = { theta: -0.75, phi: 1.02, dist: 40, target: new THREE.Vector3(), span: 12 };
  let groups = [], meshes = [], last = null;
  let idle = !reducedMotion, idleFrame = null, onScreen = true;

  function frame() {
    const { theta, phi, dist, target } = view;
    camera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), target.y + dist * Math.cos(phi), target.z + dist * Math.sin(phi) * Math.cos(theta));
    camera.lookAt(target);
    // Hide flaps on the camera's side so they never block the view inside.
    const p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const f of flaps) {
      if (!f.parent) continue;
      f.parent.getWorldQuaternion(q);
      f.getWorldPosition(p);
      n.copy(f.userData.normal).applyQuaternion(q);
      f.visible = n.dot(camera.position.clone().sub(p)) < 0;
    }
  }
  let queued = false;
  function draw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; frame(); renderer.render(world, camera); });
  }
  function idleLoop() {
    idleFrame = null;
    if (!idle || !onScreen || document.hidden) return;
    if (!anim) { view.theta += 0.0016; draw(); }
    idleFrame = requestAnimationFrame(idleLoop);
  }
  function wake() { if (idle && !idleFrame) idleFrame = requestAnimationFrame(idleLoop); }
  function stopIdle() { idle = false; if (idleFrame) cancelAnimationFrame(idleFrame); idleFrame = null; }
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; wake(); }).observe(host);
  document.addEventListener("visibilitychange", wake);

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
    flaps.length = 0;
  }

  /** Shows one or more packed cartons side by side. shipments: [{ carton, placed, cog? }] */
  function show(shipments, { animate = false, keepView = false } = {}) {
    stop();
    clear();
    last = shipments;
    if (!shipments.length) { draw(); return; }
    const gap = 6;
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
      view.dist = span * (shipments.length > 1 ? 3.8 : 5.1);
      view.target.set(0, maxH * 0.3, 0);
    }
    lightFor(span);
    if (animate && !reducedMotion) play();
    else showCount(meshes.length);
    wake();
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
    const start = performance.now(), gap = Math.min(170, 2400 / meshes.length), fall = 340;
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
    stopIdle();
    clear();
    last = null;
    const scene = new THREE.Group();
    const span = Math.max(carton.l, carton.w, carton.h);
    scene.add(stagingTape(span * 1.3, span * 1.3));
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
    view.dist = span * 4.6;
    view.target.set(0, span * 0.5, 0);
    lightFor(span * 1.5);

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
        items[k].material = items[k].material.map((m) => {
          const d = m.clone();
          d.color = new THREE.Color(0xff8a7a);
          d.emissive = new THREE.Color(0x9a1b0e);
          d.emissiveIntensity = 0.55;
          return d;
        });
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

  /* ---------- Input ---------- */

  const pointers = new Map();
  let pinch = 0;
  host.addEventListener("pointerdown", (e) => {
    host.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    hint.style.opacity = 0;
    stopIdle();
  });
  host.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) { hover(e); return; }
    tip.style.opacity = 0;
    if (pointers.size === 1) {
      view.theta -= (e.clientX - prev.x) * 0.008;
      view.phi = Math.min(1.45, Math.max(0.2, view.phi - (e.clientY - prev.y) * 0.008));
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
  host.addEventListener("wheel", (e) => { e.preventDefault(); stopIdle(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  function zoom(f) {
    view.dist = Math.min(view.span * 7, Math.max(view.span * 1.3, view.dist * f));
    draw();
  }
  host.tabIndex = 0;
  host.addEventListener("keydown", (e) => {
    const step = 0.12;
    if (e.key === "ArrowLeft") view.theta += step;
    else if (e.key === "ArrowRight") view.theta -= step;
    else if (e.key === "ArrowUp") view.phi = Math.max(0.2, view.phi - step);
    else if (e.key === "ArrowDown") view.phi = Math.min(1.45, view.phi + step);
    else if (e.key === "+" || e.key === "=") zoom(0.9);
    else if (e.key === "-") zoom(1.1);
    else return;
    e.preventDefault();
    stopIdle();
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

  return { show, snapshot, play, stop, showCount, playDrop, count: () => meshes.length, hideHint: () => (hint.style.opacity = 0), stopIdle };
}
