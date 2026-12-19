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
    const liveNoop = { queue: noop, place: () => Promise.resolve(), divert: () => Promise.resolve(), ghost: noop, draw: noop, cartonAt: noop, count: () => 0, onBelt: () => 0 };
    const truckNoop = { slider: noop, load: () => Promise.resolve(), unload: () => Promise.resolve(), setLoads: noop, draw: noop };
    return { show: noop, snapshot: noop, play: noop, stop: noop, showCount: noop, playDrop: () => Promise.resolve(), live: () => liveNoop, truck: () => truckNoop, count: () => 0, hideHint: noop, stopIdle: noop };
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
    // A wrapped item: the product at its own size, inside a translucent shell of bubble wrap.
    const t = p.wrap || 0;
    const core = { l: p.l - 2 * t, w: p.w - 2 * t, h: p.h - 2 * t };
    const k = `${core.l},${core.h},${core.w}`;
    if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(core.l, core.h, core.w));
    // Faces of BoxGeometry: +x, -x, +y, -y, +z, -z. Box axes: x = length, y = height, z = width.
    const side = (w, h) => faceTexture(p, w, h, "side");
    const mats = [side(core.w, core.h), side(core.w, core.h), faceTexture(p, core.l, core.w, "top"), faceTexture(p, core.l, core.w, "top"), side(core.l, core.h), side(core.l, core.h)];
    const mesh = new THREE.Mesh(geoCache.get(k), mats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (t > 0) mesh.add(wrapShell(p.l, p.h, p.w, t));
    mesh.userData = { item: p, rest: new THREE.Vector3(p.x + p.l / 2 - c.l / 2, p.z + p.h / 2, p.y + p.w / 2 - c.w / 2) };
    mesh.position.copy(mesh.userData.rest);
    return mesh;
  }

  /* ---------- Protective packaging ---------- */

  // Bubble cushioning: a clear film with rows of air cells, drawn once and tiled.
  const bubbleTex = (() => {
    const s = 128, cv = Object.assign(document.createElement("canvas"), { width: s, height: s }), g = cv.getContext("2d");
    g.fillStyle = "#bcd2e4"; g.fillRect(0, 0, s, s);
    const r = 11, dx = 32, dy = 28;
    for (let row = -1; row * dy < s + dy; row++) {
      for (let col = -1; col * dx < s + dx; col++) {
        const x = col * dx + (row % 2 ? dx / 2 : 0), y = row * dy;
        const grd = g.createRadialGradient(x - r * 0.35, y - r * 0.4, 1, x, y, r);
        grd.addColorStop(0, "rgba(255,255,255,.95)"); grd.addColorStop(0.45, "rgba(236,244,250,.6)"); grd.addColorStop(1, "rgba(150,175,195,.55)");
        g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = maxAniso;
    return t;
  })();
  const bubbleMats = new Map();
  // One material per tiling density, so bubbles stay about 1/2 in across on any size of wrap.
  function bubbleMat(repeatX, repeatY, opacity = 0.55) {
    const k = `${repeatX.toFixed(1)}x${repeatY.toFixed(1)}|${opacity}`;
    if (!bubbleMats.has(k)) {
      const map = bubbleTex.clone();
      map.needsUpdate = true;
      map.repeat.set(repeatX, repeatY);
      bubbleMats.set(k, new THREE.MeshStandardMaterial({ map, color: 0xffffff, roughness: 0.22, metalness: 0, transparent: true, opacity, depthWrite: false }));
    }
    return bubbleMats.get(k);
  }
  const BUBBLE_IN = 2; // inches per texture tile (4 cells across)

  // A box with rounded edges: wrap is soft, so its corners round over.
  function roundedBox(l, h, w, r, seg = 4) {
    const g = new THREE.BoxGeometry(l, h, w, seg, seg, seg);
    const pos = g.attributes.position, v = new THREE.Vector3(), inner = new THREE.Vector3(l / 2 - r, h / 2 - r, w / 2 - r);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const c = new THREE.Vector3(Math.max(-inner.x, Math.min(inner.x, v.x)), Math.max(-inner.y, Math.min(inner.y, v.y)), Math.max(-inner.z, Math.min(inner.z, v.z)));
      const d = v.clone().sub(c);
      if (d.lengthSq() > 1e-9) v.copy(c.add(d.setLength(r)));
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  }
  function wrapShell(l, h, w, t) {
    const r = Math.min(t * 0.9, Math.min(l, h, w) / 2 - 0.01);
    const m = (a, b) => bubbleMat(a / BUBBLE_IN, b / BUBBLE_IN);
    // Faces: +x, -x, +y, -y, +z, -z.
    const mats = [m(w, h), m(w, h), m(l, w), m(l, w), m(l, h), m(l, h)];
    const shell = new THREE.Mesh(roundedBox(l * 0.995, h * 0.995, w * 0.995, r), mats);
    shell.renderOrder = 4;
    shell.raycast = () => {};
    return shell;
  }

  /**
   * The lining: cushioning on the floor and walls of the carton, d inches thick. Walls on the
   * camera's side hide like the flaps, so you see into the carton. (The top layer goes in at
   * sealing time, so an open carton doesn't show it.)
   */
  function liningGroup(c, d) {
    const g = new THREE.Group();
    const slab = (l, h, w, x, y, z, normal, opacity) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), [
        bubbleMat(w / BUBBLE_IN, h / BUBBLE_IN, opacity), bubbleMat(w / BUBBLE_IN, h / BUBBLE_IN, opacity),
        bubbleMat(l / BUBBLE_IN, w / BUBBLE_IN, opacity), bubbleMat(l / BUBBLE_IN, w / BUBBLE_IN, opacity),
        bubbleMat(l / BUBBLE_IN, h / BUBBLE_IN, opacity), bubbleMat(l / BUBBLE_IN, h / BUBBLE_IN, opacity)]);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      m.renderOrder = 3;
      if (normal) { m.userData.normal = new THREE.Vector3(...normal); flaps.push(m); }
      g.add(m);
    };
    const e = 0.04; // stay just inside the board
    slab(c.l - e, d, c.w - e, 0, d / 2, 0, null, 0.7);
    const H = c.h - d;
    slab(d, H, c.w - 2 * d - e, -c.l / 2 + d / 2, d + H / 2, 0, [-1, 0, 0], 0.55);
    slab(d, H, c.w - 2 * d - e, c.l / 2 - d / 2, d + H / 2, 0, [1, 0, 0], 0.55);
    slab(c.l - e, H, d, 0, d + H / 2, -c.w / 2 + d / 2, [0, 0, -1], 0.55);
    slab(c.l - e, H, d, 0, d + H / 2, c.w / 2 - d / 2, [0, 0, 1], 0.55);
    return g;
  }

  // Crumpled kraft paper: a lumpy ball with a creased, matte surface.
  const paperGeos = [0, 1, 2].map((n) => {
    const g = new THREE.IcosahedronGeometry(0.5, 2);
    const pos = g.attributes.position, v = new THREE.Vector3();
    let seed = 97 + n * 1013;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bumps = Array.from({ length: 9 }, () => [new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), 0.1 + rnd() * 0.16]);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const dir = v.clone().normalize();
      let k = 1;
      for (const [b, a] of bumps) k -= a * Math.pow(Math.max(0, dir.dot(b)), 6);
      v.multiplyScalar(k);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  });
  paperGeos.forEach((g) => g.computeVertexNormals());
  // Drawn see-through, so the goods stay visible behind the fill.
  const paperMat = new THREE.MeshStandardMaterial({ map: kraft, color: 0xd9b88e, roughness: 1, flatShading: true, transparent: true, opacity: 0.5, depthWrite: false });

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

  /* ---------- Air pillows ---------- */

  // Inflated film cushions: translucent, slightly glossy, a little lumpy.
  const pillowGeo = (() => {
    // A superellipsoid: boxy in plan, rounded in section, like an inflated film pillow.
    const g = new THREE.SphereGeometry(0.5, 28, 16);
    const pos = g.attributes.position, v = new THREE.Vector3();
    const shape = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).multiplyScalar(2); // unit sphere
      const x = shape(v.x, 0.35), z = shape(v.z, 0.45), y = shape(v.y, 0.8);
      // A welded seam runs around the ends: pinch slightly toward the long ends.
      const seam = 1 - 0.18 * Math.pow(Math.abs(x), 8);
      pos.setXYZ(i, x * 0.5, y * 0.5 * seam, z * 0.5 * seam);
    }
    g.computeVertexNormals();
    return g;
  })();
  const pillowMat = new THREE.MeshStandardMaterial({ color: 0xeef4fa, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false });

  /**
   * Fills a carton's empty space, in carton-local coordinates (origin at the carton's floor center).
   * kind: "pillows" (air pillows, around breakables) or "paper" (crumpled kraft paper, around sturdy goods).
   * inset: the lining thickness; fill goes inside it. The fill is illustrative: the simulation
   * models it as cushioning and drag.
   */
  function voidFill(c, placed, kind = "pillows", inset = 0) {
    const g = new THREE.Group();
    const L = c.l - 2 * inset, W = c.w - 2 * inset, Hh = c.h - 2 * inset;
    const paper = kind === "paper";
    // A typical pillow is about 8 x 4 x 2.5 in; smaller spaces get smaller pillows. Paper wads are about 3 in.
    const pl = paper ? Math.max(1.6, Math.min(3, Math.min(L, W) / 3)) : Math.max(2.4, Math.min(8, Math.min(L, W) / 2));
    const pw = paper ? pl : pl / 2, ph = paper ? pl * 0.8 : Math.max(1, pw * 0.62);
    const max = paper ? 420 : 360;
    const margin = 0.15;
    const blocked = (x0, y0, z0, x1, y1, z1) => placed.some((p) =>
      x0 < p.x + p.l + margin && p.x - margin < x1 && y0 < p.y + p.w + margin && p.y - margin < y1 && z0 < p.z + p.h + margin && p.z - margin < z1);
    let seed = Math.round(c.l * 31 + c.w * 17 + c.h * 7);
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let count = 0;
    // The fill comes up to the top of the goods (and a little past), as packers fill before closing.
    const top = Math.min(Hh, Math.max(ph, ...placed.map((p) => p.z + p.h - inset)) + ph * 0.5);
    for (let layer = 0, z = 0; z + ph * 0.6 <= top + 1e-6 && count < max; layer++, z += ph) {
      const turned = layer % 2 === 1; // alternate the direction each layer, as packers do
      const a = turned ? pw : pl, b = turned ? pl : pw;
      const nx = Math.floor(L / a + 1e-6), ny = Math.floor(W / b + 1e-6);
      // Spread the cells to the walls, so no strip of floor shows bare.
      const sa = L / nx, sb = W / ny;
      for (let i = 0; i < nx && count < max; i++) {
        for (let j = 0; j < ny && count < max; j++) cell(inset + i * sa, inset + j * sb, inset + z, sa, sb, ph, 0);
      }
    }
    // Packers fill around the goods with smaller cushions: split a blocked cell into eighths, twice.
    function cell(x, y, zz, a, b, h, depth) {
      if (count >= max || zz + h * 0.5 > inset + top + 1e-6) return;
      if (!blocked(x, y, zz, x + a, y + b, zz + h)) { put(x, y, zz, a, b, h); return; }
      if (depth >= 2 || Math.min(a, b) / 2 < 0.9 || h / 2 < 0.6) return;
      for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]]) {
        cell(x + dx * a / 2, y + dy * b / 2, zz + dz * h / 2, a / 2, b / 2, h / 2, depth + 1);
      }
    }
    function put(x, y, zz, a, b, h) {
      let m;
      if (paper) {
        m = new THREE.Mesh(paperGeos[count % 3], paperMat);
        const s0 = 1.05 + rnd() * 0.25;
        m.scale.set(a * s0, h * (1.1 + rnd() * 0.2), b * s0);
        m.rotation.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
        m.renderOrder = 5;
      } else {
        m = new THREE.Mesh(pillowGeo, pillowMat);
        // The pillow's long axis is x: lay it along the longer side of its space.
        const along = a >= b;
        m.scale.set((along ? a : b) * 1.02, h * 1.12, (along ? b : a) * 1.02); // neighbours press slightly into each other
        m.rotation.y = (along ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.25;
        m.rotation.z = (rnd() - 0.5) * 0.12;
        m.renderOrder = 5;
      }
      m.receiveShadow = true;
      m.position.set(x + a / 2 - c.l / 2, zz + h / 2, y + b / 2 - c.w / 2);
      m.raycast = () => {};
      g.add(m);
      count++;
    }
    g.userData.count = count;
    return g;
  }

  /** Lining and void fill for a protected packing, in carton-local coordinates. */
  function packaging(c, placed, protection) {
    const g = new THREE.Group();
    const fill = protection.fill === "none" ? new THREE.Group() : voidFill(c, placed, protection.fill, protection.lining);
    if (protection.lining > 0) g.add(liningGroup(c, protection.lining));
    g.add(fill);
    g.userData.fill = fill;
    return g;
  }

  /* ---------- Camera, drawing, idle orbit ---------- */

  const view = { theta: -0.75, phi: 1.02, dist: 40, target: new THREE.Vector3(), span: 12 };
  let groups = [], meshes = [], last = null;
  const hooks = [], overlays = [];
  let idle = !reducedMotion, idleFrame = null, onScreen = true;

  function frame() {
    const { theta, phi, dist, target } = view;
    camera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), target.y + dist * Math.cos(phi), target.z + dist * Math.sin(phi) * Math.cos(theta));
    camera.lookAt(target);
    for (const h of hooks) h();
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
    hooks.length = 0;
    for (const o of overlays) o.remove();
    overlays.length = 0;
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
    for (const { carton: c, placed, cog, protection } of shipments) {
      const g = cartonGroup(c);
      g.add(stagingTape(c.l, c.w));
      if (protection) { g.userData.pack = packaging(c, placed, protection); g.add(g.userData.pack); }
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
    for (const g of groups) {
      if (g.userData.cog) g.userData.cog.visible = n === meshes.length;
      // Void fill goes in last, once every item is in place.
      if (g.userData.pack) g.userData.pack.userData.fill.visible = n === meshes.length;
    }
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
    for (const g of groups) {
      if (g.userData.cog) g.userData.cog.visible = false;
      if (g.userData.pack) g.userData.pack.userData.fill.visible = false;
    }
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
  function playDrop(carton, placed, result, { speed = 0.6, onPhase, protection = null } = {}) {
    stop();
    stopIdle();
    clear();
    last = null;
    const scene = new THREE.Group();
    const span = Math.max(carton.l, carton.w, carton.h);
    scene.add(stagingTape(span * 1.3, span * 1.3));
    const box = cartonGroup(carton);
    // A protected packing shows its lining and fill. They ride with the carton.
    if (protection) box.add(packaging(carton, placed, protection));
    else if (result.voidFill) box.add(voidFill(carton, placed, "pillows"));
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

  /* ---------- Live robot cell ---------- */

  // Machine materials: painted steel, brushed aluminium, black rubber belt, safety yellow.
  const steel = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.55, metalness: 0.6 });
  const alu = new THREE.MeshStandardMaterial({ color: 0xb9c0c7, roughness: 0.35, metalness: 0.85 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.9 });
  const safety = new THREE.MeshStandardMaterial({ color: 0xe0b334, roughness: 0.5, metalness: 0.2 });
  const boxAt = (mat, sx, sy, sz, x, y, z, parent) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  /**
   * A live packing cell: cartons side by side, items added one at a time. With robot: true the
   * first carton gets a conveyor and a gantry robot with a suction gripper that picks each item
   * off the belt and places it. Returns a controller: { queue, place, divert, ghost, reset, cartonAt }.
   */
  function live(cartons, { robot = false, labels = [] } = {}) {
    stop();
    clear();
    last = null;
    const gap = 8;
    const belt = robot ? { len: 34, w: 14, y: 9 } : null;
    const lead = robot ? belt.len + 6 : 0;
    const width = lead + cartons.reduce((a, c) => a + c.l, 0) + gap * (cartons.length - 1);
    let x = -width / 2 + lead;
    const gs = cartons.map((c) => {
      const g = cartonGroup(c);
      g.add(stagingTape(c.l, c.w));
      g.position.x = x + c.l / 2;
      x += c.l + gap;
      world.add(g);
      groups.push(g);
      return g;
    });
    // A label stencilled on the floor in front of each carton.
    labels.forEach((text, k) => {
      if (!text || !gs[k]) return;
      const cv = Object.assign(document.createElement("canvas"), { width: 1024, height: 128 }), g = cv.getContext("2d");
      g.fillStyle = "rgba(233,236,240,.9)";
      g.font = "600 64px Archivo, -apple-system, 'Segoe UI', sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text.toUpperCase(), 512, 64);
      const tex = canvasTexture(cv);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(cartons[k].l * 1.15, (cartons[k].l * 1.15) / 8), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(0, 0.06, cartons[k].w / 2 + 7.5);
      gs[k].add(plane);
    });
    const c0 = cartons[0], g0 = gs[0];
    // Carton-local coordinates of a packed box's center.
    const rest = (c, p) => new THREE.Vector3(p.x + p.l / 2 - c.l / 2, p.z + p.h / 2, p.y + p.w / 2 - c.w / 2);
    const rig = {};
    if (robot) {
      // Conveyor: a belt on a steel frame, running toward the carton along x, its end beside it.
      const cv = new THREE.Group();
      cv.position.set(-c0.l / 2 - 4 - belt.len / 2, 0, 0); // in carton-0 local space
      g0.add(cv);
      boxAt(rubber, belt.len, 0.5, belt.w, 0, belt.y - 0.25, 0, cv);
      boxAt(steel, belt.len + 1, 1.4, 0.6, 0, belt.y - 1, belt.w / 2 + 0.3, cv);
      boxAt(steel, belt.len + 1, 1.4, 0.6, 0, belt.y - 1, -belt.w / 2 - 0.3, cv);
      for (const lx of [-belt.len / 2 + 2, belt.len / 2 - 2]) for (const lz of [belt.w / 2, -belt.w / 2]) boxAt(steel, 0.9, belt.y - 1.7, 0.9, lx, (belt.y - 1.7) / 2, lz, cv);
      for (let k = -belt.len / 2 + 1.5; k < belt.len / 2; k += 3) boxAt(alu, 0.5, 0.18, belt.w - 0.4, k, belt.y + 0.05, 0, cv).castShadow = false;
      boxAt(safety, 0.7, 0.6, belt.w + 1.6, belt.len / 2 + 0.2, belt.y - 0.3, 0, cv); // end stop
      rig.pickX = -c0.l / 2 - 4 - 4; // where the robot picks, near the belt's end
      rig.beltY = belt.y;
      // Gantry: four posts, two rails along x, a bridge along z, a carriage and a vertical axis.
      const top = c0.h + 22, x0 = rig.pickX - 9, x1 = c0.l / 2 + 4, zr = Math.max(c0.w, belt.w) / 2 + 5;
      const frame = new THREE.Group();
      g0.add(frame);
      for (const px of [x0, x1]) for (const pz of [zr, -zr]) boxAt(steel, 1.6, top, 1.6, px, top / 2, pz, frame);
      for (const pz of [zr, -zr]) { boxAt(alu, x1 - x0 + 1.6, 1.4, 1.4, (x0 + x1) / 2, top + 0.7, pz, frame); boxAt(safety, x1 - x0, 0.25, 0.3, (x0 + x1) / 2, top + 1.5, pz, frame); }
      const bridge = new THREE.Group();
      frame.add(bridge);
      boxAt(alu, 2.2, 1.8, zr * 2 + 1.4, 0, top + 2.3, 0, bridge);
      const carriage = new THREE.Group();
      bridge.add(carriage);
      boxAt(steel, 3.4, 2.6, 3.4, 0, top + 2.3, 0, carriage);
      const rod = boxAt(alu, 1, 1, 1, 0, 0, 0, carriage);
      const head = new THREE.Group();
      carriage.add(head);
      boxAt(steel, 3.2, 0.8, 3.2, 0, 0.4, 0, head);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.5, 24), rubber);
      cup.position.y = -0.05;
      head.add(cup);
      Object.assign(rig, { top, bridge, carriage, rod, head, x0, x1 });
      rig.move = (hx, hy, hz) => {
        bridge.position.x = hx;
        carriage.position.z = hz;
        head.position.y = hy;
        const len = Math.max(0.5, top + 1 - hy);
        rod.scale.set(1, len, 1);
        rod.position.y = hy + len / 2;
      };
      rig.home = new THREE.Vector3(rig.pickX, c0.h + 8, 0);
      rig.move(rig.home.x, rig.home.y, rig.home.z);
    }
    const span = Math.max(width, Math.max(...cartons.map((c) => c.w)) + 10, robot ? c0.h + 24 : 0);
    view.span = span;
    // Look along the line of equipment from the front, a little from the right, and aim right of
    // center so the comparison carton clears the score panel.
    view.theta = -0.3;
    view.phi = 0.95;
    view.dist = span * (robot ? 1.7 : 2.9);
    view.target.set(width * (robot ? 0.3 : 0.2), Math.max(...cartons.map((c) => c.h)) * (robot ? 0.35 : 0.1), 0);
    lightFor(span * 0.8);
    stopIdle();
    draw();

    let queueMeshes = [];
    const ghosts = [];
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const tween = (ms, f) => new Promise((resolve) => {
      if (reducedMotion || ms <= 0) { f(1); draw(); resolve(); return; }
      const t0 = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        f(ease(t));
        draw();
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    const meshFor = (c, p) => {
      const m = itemMesh({ ...p, wrap: 0 }, c);
      meshes.push(m);
      return m;
    };
    const api = {
      cartonAt: (k) => gs[k],
      /** Items drawn in carton k (not counting the belt). */
      count: (k) => gs[k].children.filter((m) => m.userData?.item && !m.userData.belt).length,
      /** Items waiting on the belt. */
      onBelt: () => g0?.children.filter((m) => m.userData.belt).length ?? 0,
      /** Shows the upcoming items on the belt; the first is at the pickup point. */
      queue(items) {
        if (!robot) return;
        // Clear every item on the belt, not just the ones still listed, so nothing is ever left behind.
        for (const m of g0.children.filter((x) => x.userData.belt)) g0.remove(m);
        queueMeshes = items.slice(0, 4).map((it, i) => {
          const p = { ...it, x: 0, y: 0, z: 0, l: it.a, w: it.b, h: it.h, line: it.id };
          const m = meshFor(c0, p);
          // Queue upstream along the belt, spaced by the items' lengths.
          m.position.set(rig.pickX - i * 9, rig.beltY + it.h / 2, 0);
          m.userData.rest = m.position.clone();
          m.userData.belt = true;
          g0.add(m);
          return m;
        });
        draw();
      },
      /** Places item p (with x, y, z, l, w, h) in carton k. The robot carries it when it's the robot's carton. */
      async place(k, p, { speed = 1 } = {}) {
        const c = cartons[k], g = gs[k];
        const target = rest(c, p);
        if (robot && k === 0 && queueMeshes.length) {
          const m = queueMeshes.shift();
          g.remove(m);
          const item = meshFor(c, p);
          item.position.copy(m.position);
          g.add(item);
          const d = (ms) => ms / speed;
          const hold = () => rig.move(item.position.x, item.position.y + p.h / 2 + 0.3, item.position.z);
          const from = rig.head.position.y;
          // Down to the item, grip, lift clear, travel, lower into place, release, back up.
          const start = new THREE.Vector3(rig.bridge.position.x, from, rig.carriage.position.z);
          await tween(d(280), (t) => rig.move(start.x + (item.position.x - start.x) * t, from + (item.position.y + p.h / 2 + 0.3 - from) * t, start.z + (item.position.z - start.z) * t));
          const clear = c.h + 4 + p.h / 2;
          const a = item.position.clone();
          // A diverted item doesn't rotate; a placed one turns to its packed orientation on the way.
          const turn = p.l !== p.a;
          await tween(d(260), (t) => { item.position.y = a.y + (clear - a.y) * t; hold(); });
          await tween(d(520), (t) => {
            item.position.x = a.x + (target.x - a.x) * t;
            item.position.z = a.z + (target.z - a.z) * t;
            if (turn) item.rotation.y = (1 - t) * (Math.PI / 2);
            hold();
          });
          await tween(d(320), (t) => { item.position.y = clear + (target.y - clear) * t; hold(); });
          item.position.copy(target);
          item.rotation.y = 0;
          item.userData.rest = target.clone();
          const up = rig.head.position.y;
          await tween(d(200), (t) => rig.move(target.x, up + 4 * t, target.z));
          return;
        }
        const item = meshFor(c, p);
        g.add(item);
        item.userData.rest = target.clone();
        const fromY = c.h + 10;
        await tween(380 / speed, (t) => { item.position.set(target.x, fromY + (target.y - fromY) * t, target.z); });
      },
      /** An item with no legal placement slides off the end of the belt into the reject chute. */
      async divert({ speed = 1 } = {}) {
        if (!robot || !queueMeshes.length) return;
        const m = queueMeshes.shift();
        const a = m.position.clone();
        m.userData.belt = false;
        await tween(420 / speed, (t) => { m.position.set(a.x, a.y - 14 * t * t, a.z + 9 * t); m.rotation.x = t * 0.9; });
        g0.remove(m);
        draw();
      },
      /** A translucent preview box at p in carton k (green if legal, red if not); null hides it. */
      ghost(k, p, ok = true) {
        let gm = ghosts[k];
        if (!p) { if (gm) gm.visible = false; draw(); return; }
        if (!gm) {
          gm = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x4cc38a, transparent: true, opacity: 0.35, depthWrite: false }));
          gm.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 })));
          gm.renderOrder = 8;
          gm.raycast = () => {};
          gs[k].add(gm);
          ghosts[k] = gm;
        }
        gm.visible = true;
        gm.material.color.set(ok ? 0x4cc38a : 0xf0604d);
        gm.scale.set(p.l, p.h, p.w);
        gm.position.copy(rest(cartons[k], p));
        draw();
      },
      draw,
    };
    return api;
  }

  /* ---------- Truck and trailer ---------- */

  const paint = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.45, metalness: 0.5 });   // trailer skin
  const reeferWhite = new THREE.MeshStandardMaterial({ color: 0xf1f2f0, roughness: 0.4, metalness: 0.2 });
  const cabPaint = new THREE.MeshStandardMaterial({ color: 0x2f5f8f, roughness: 0.32, metalness: 0.55 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xe6e9ec, roughness: 0.15, metalness: 0.95 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x141c26, roughness: 0.08, metalness: 0.4 });
  const tire = new THREE.MeshStandardMaterial({ color: 0x151719, roughness: 0.85 });
  const darkPlastic = new THREE.MeshStandardMaterial({ color: 0x1e2227, roughness: 0.7, metalness: 0.1 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff1c8, emissiveIntensity: 0.6, roughness: 0.2 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffb347, emissive: 0xff9a1f, emissiveIntensity: 0.4, roughness: 0.3 });
  const deck = new THREE.MeshStandardMaterial({ color: 0x8a6440, roughness: 0.85 });
  const palletWood = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.9 });
  const film = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.18, depthWrite: false });
  const stopColor = (k) => new THREE.Color(css(`--s${((k - 1) % 8) + 1}`) || "#888");
  const stopMats = new Map();
  function stopMat(k) {
    if (!stopMats.has(k)) {
      const cv = Object.assign(document.createElement("canvas"), { width: 256, height: 256 }), g = cv.getContext("2d");
      g.fillStyle = "#" + stopColor(k).getHexString(); g.fillRect(0, 0, 256, 256);
      // Carton seams under the film.
      g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 3;
      for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
      g.fillStyle = "rgba(255,255,255,.92)"; g.font = "700 54px Archivo, -apple-system, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(`STOP ${k}`, 128, 128);
      stopMats.set(k, new THREE.MeshStandardMaterial({ map: canvasTexture(cv), roughness: 0.75 }));
    }
    return stopMats.get(k);
  }
  const wheel = (r, w) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 28), tire); m.rotation.x = Math.PI / 2; m.castShadow = true; return m; };
  function axle(x, zHalf, r, dual, parent) {
    const g = new THREE.Group();
    g.position.set(x, r, 0);
    for (const sz of [-1, 1]) {
      const n = dual ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const w = wheel(r, 10);
        w.position.z = sz * (zHalf - 6 - i * 11);
        g.add(w);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.45, 10.4, 20), chrome);
        hub.rotation.x = Math.PI / 2;
        hub.position.z = w.position.z;
        g.add(hub);
      }
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, zHalf * 2 - 20, 10), steel);
    beam.rotation.x = Math.PI / 2;
    g.add(beam);
    parent.add(g);
    return g;
  }

  /**
   * The cab's side profile, extruded to its width: bumper, sloped hood, raked windshield, roof
   * fairing and (for a sleeper) the sleeper box, with an arch over the steer wheel. x runs back
   * from the bumper face, y up from the ground; the steer axle sits 40 in behind the bumper.
   */
  function cabProfile(sleeper) {
    const s = new THREE.Shape();
    const back = sleeper ? 232 : 156;
    const pts = sleeper
      ? [[0, 24], [0, 52], [6, 61], [68, 69], [78, 74], [102, 117], [116, 122], [146, 138], [170, 146], [226, 146], [back, 140], [back, 38]]
      : [[0, 24], [0, 52], [6, 61], [68, 69], [78, 74], [102, 117], [116, 122], [148, 123], [back, 117], [back, 38]];
    s.moveTo(...pts[0]);
    for (const p of pts.slice(1)) s.lineTo(...p);
    const a0 = Math.asin(16 / 24);
    s.lineTo(40 + 24 * Math.cos(a0), 38);
    s.absarc(40, 22, 24, a0, Math.PI - a0, false);
    s.lineTo(12, 38);
    s.lineTo(4, 26);
    s.lineTo(0, 24);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 90, bevelEnabled: true, bevelThickness: 4, bevelSize: 4, bevelSegments: 4, steps: 1, curveSegments: 18 });
    geo.translate(0, 0, -45);
    return { geo, back };
  }

  /**
   * A tractor and trailer with a load plan. spec: { rig, deckHeight } where rig comes from
   * trailer.js's makeRig (trailer and tractor dimensions). Returns { slider, load, unload, setLoads, draw }.
   * Rows are pallet rows from trailer.js: { x (center from the inside nose wall), left, right }.
   */
  function truck(spec) {
    stop();
    clear();
    last = null;
    const rig = spec.rig, T = rig.trailer, C = rig.tractor, deckH = spec.deckHeight ?? 50;
    const front = T.reefer ? 5 : 3, Lt = T.length + front + 3, Wt = T.width + 5;
    const root = new THREE.Group();
    world.add(root);
    groups.push(root);
    const noseX = -Lt / 2 + front; // world x of the inside nose wall
    const tx = (x) => noseX + x;
    const skin = T.reefer ? reeferWhite : paint;
    // Trailer body: floor, nose wall, both side walls with logistics posts, roof rails, rear frame.
    const body = new THREE.Group();
    root.add(body);
    boxAt(deck, Lt, 3, Wt, 0, deckH - 1.5, 0, body);
    boxAt(steel, Lt, 8, Wt, 0, deckH - 7, 0, body).castShadow = true; // floor frame
    boxAt(skin, front, T.height + 4, Wt, -Lt / 2 + front / 2, deckH + T.height / 2, 0, body).castShadow = false;
    // The side walls fade to a ghost on whichever side faces the camera, so the load is always visible.
    const walls = [];
    for (const sz of [-1, 1]) {
      const g = new THREE.Group();
      const mat = skin.clone();
      mat.transparent = true;
      const w = boxAt(mat, Lt, T.height + 4, 2, 0, deckH + T.height / 2, sz * (Wt / 2 - 1), g);
      w.castShadow = false;
      const posts = new THREE.Group();
      for (let x = -Lt / 2 + 24; x < Lt / 2 - 6; x += 24) boxAt(alu, 2.2, T.height, 1.4, x, deckH + T.height / 2, sz * (Wt / 2 - 2.6), posts).castShadow = false;
      g.add(posts);
      // Bottom rail with reflective tape, the way DOT conspicuity tape runs along a van.
      boxAt(alu, Lt, 5, 1.2, 0, deckH + 1, sz * (Wt / 2 + 0.2), g).castShadow = false;
      for (let x = -Lt / 2 + 12; x < Lt / 2 - 12; x += 24) boxAt(x % 48 < 24 ? lamp : amber, 12, 2, 0.4, x, deckH + 1, sz * (Wt / 2 + 0.9), g);
      body.add(g);
      walls.push({ g, w, mat, posts, z: sz });
    }
    for (const sz of [-1, 1]) boxAt(alu, Lt, 3, 3, 0, deckH + T.height + 2.5, sz * (Wt / 2 - 1.5), body).castShadow = false;
    // Rear door frame, doors swung open flat against the sides.
    const rearX = Lt / 2;
    for (const sz of [-1, 1]) {
      boxAt(alu, 4, T.height + 6, 4, rearX - 2, deckH + T.height / 2, sz * (Wt / 2 - 2), body).castShadow = false;
      const door = boxAt(skin, Wt / 2 - 2, T.height, 1.6, rearX + 1 + (Wt / 2 - 2) / 2 - (Wt / 2 - 2) / 2, deckH + T.height / 2, sz * (Wt / 2 + 1.4), body);
      door.position.x = rearX - (Wt / 2 - 2) / 2 + 1;
      door.castShadow = false;
    }
    boxAt(alu, 4, 5, Wt + 4, rearX - 2, deckH + T.height + 3, 0, body).castShadow = false;
    boxAt(steel, 6, 10, Wt - 4, rearX - 3, deckH - 14, 0, body); // ICC bumper
    for (const sz of [-1, 1]) { const m = boxAt(lamp.clone(), 1, 6, 10, rearX + 0.6, deckH - 6, sz * (Wt / 2 - 12), body).material; m.color.set(0xc0281e); m.emissive.set(0xff2a1f); }
    // Landing gear and side skirts.
    for (const sz of [-1, 1]) {
      boxAt(steel, 4, deckH - 10, 4, noseX + 96, (deckH - 10) / 2 + 2, sz * (Wt / 2 - 16), body);
      boxAt(steel, 10, 2, 10, noseX + 96, 1, sz * (Wt / 2 - 16), body);
    }
    // Refrigeration unit on the nose.
    if (T.reefer) {
      const unit = boxAt(reeferWhite, 22, 74, 76, -Lt / 2 - 11, deckH + T.height - 40, 0, body);
      unit.castShadow = true;
      boxAt(darkPlastic, 0.6, 50, 60, -Lt / 2 - 22.3, deckH + T.height - 40, 0, body); // grille
    }
    // Trailer tandem on its slider.
    const tandem = new THREE.Group();
    root.add(tandem);
    const r = 20;
    axle(0, Wt / 2, r, true, tandem); axle(-T.slider.spread, Wt / 2, r, true, tandem);
    boxAt(steel, T.slider.spread + 40, 6, Wt - 30, -T.slider.spread / 2, deckH - 14, 0, tandem);
    for (const sz of [-1, 1]) boxAt(darkPlastic, 1, 24, 22, 22, 18, sz * (Wt / 2 - 10), tandem); // mud flaps

    // Tractor: positions follow the rig's wheelbase and fifth wheel.
    const tractor = new THREE.Group();
    root.add(tractor);
    const kp = tx(T.kingpin);
    const driveC = kp + C.fifthWheel, steerX = driveC - C.wheelbase, bumper = steerX - 40;
    const sleeper = C.id !== "daycab";
    const { geo, back } = cabProfile(sleeper);
    const cab = new THREE.Mesh(geo, cabPaint);
    cab.position.set(bumper, 0, 0);
    cab.castShadow = true; cab.receiveShadow = true;
    tractor.add(cab);
    // Windshield on the rake, side windows, grille, lights, mirrors.
    const ws = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(24, 43), 1, 82), glass);
    ws.position.set(bumper + 90, 96, 0);
    ws.rotation.z = Math.atan2(43, 24);
    tractor.add(ws);
    for (const sz of [-1, 1]) {
      boxAt(glass, 32, 26, 0.6, bumper + 122, 104, sz * 49.4, tractor);
      boxAt(darkPlastic, 3, 14, 6, bumper + 82, 100, sz * 56, tractor); // mirror
      boxAt(chrome, 1.2, 1.2, 10, bumper + 82, 106, sz * 51, tractor);
      boxAt(lamp, 2, 6, 12, bumper - 0.5, 54, sz * 32, tractor);       // headlight
    }
    boxAt(chrome, 2, 30, 40, bumper - 0.6, 46, 0, tractor);              // grille
    boxAt(chrome, 6, 12, 96, bumper - 2, 28, 0, tractor);                // bumper
    // Frame rails, fifth wheel, tanks, stacks, deck plate, fenders over the drives.
    for (const sz of [-1, 1]) boxAt(steel, driveC + 60 - bumper, 10, 4, (bumper + driveC + 60) / 2, 32, sz * 16, tractor);
    boxAt(steel, 40, 6, 52, kp, deckH - 11, 0, tractor);
    const tankX = bumper + (sleeper ? 150 : 112);
    for (const sz of [-1, 1]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, sleeper ? 60 : 44, 24), chrome);
      tank.rotation.z = Math.PI / 2; tank.position.set(tankX, 28, sz * 40); tank.castShadow = true; tractor.add(tank);
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 76, 12), chrome);
      stack.position.set(bumper + back + 6, 112, sz * 46); tractor.add(stack);
    }
    for (const sz of [-1, 1]) {
      boxAt(darkPlastic, 70, 2, 22, driveC, 46, sz * 39, tractor);       // quarter fenders
      boxAt(darkPlastic, 1, 24, 22, driveC + 40, 18, sz * 39, tractor);  // mud flaps
    }
    axle(driveC + C.driveSpread / 2, 50, r, true, tractor); axle(driveC - C.driveSpread / 2, 50, r, true, tractor);
    axle(steerX, 48, r, false, tractor);
    for (const m of tractor.children) if (m.isMesh) m.castShadow = true;

    // Fade the near side wall every frame.
    hooks.push(() => {
      for (const w of walls) {
        const facing = Math.sign(camera.position.z) === w.z && Math.abs(camera.position.z) > 20;
        w.mat.opacity = facing ? 0.1 : 1;
        w.mat.depthWrite = !facing;
        w.posts.visible = !facing;
      }
    });

    // Axle weight tags: HTML, so they stay sharp, and kept clear of the page's panels.
    const overlay = Object.assign(document.createElement("div"), { className: "axle-tags" });
    overlay.innerHTML = `<svg class="axle-leaders" aria-hidden="true"></svg>`;
    host.append(overlay);
    overlays.push(overlay);
    const svg = overlay.firstChild;
    const tagNames = { steer: "Steer", drives: "Drives", trailer: "Trailer tandem" };
    const tags = {};
    for (const k of Object.keys(tagNames)) {
      const el = Object.assign(document.createElement("div"), { className: "axle-tag" });
      el.innerHTML = `<span class="t"></span><span class="v"></span>`;
      overlay.append(el);
      tags[k] = { el, x: 0 };
    }
    tags.steer.x = steerX; tags.drives.x = driveC;
    const avoid = () => [...document.querySelectorAll(".stage .panel, .stage .manifest, .stage .dock, .stage .title, .stage header.bar, .stage .editor:not([hidden])")]
      .map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    const v3 = new THREE.Vector3();
    function project(x, y, z) {
      v3.set(x, y, z).project(camera);
      return { x: (v3.x * 0.5 + 0.5) * host.clientWidth, y: (-v3.y * 0.5 + 0.5) * host.clientHeight, behind: v3.z > 1 };
    }
    // Candidate offsets for a tag, cheapest first: a level up costs about as much as 120 px sideways.
    const TAG_SPOTS = [];
    for (let lv = 0; lv < 4; lv++) for (let dx = -480; dx <= 480; dx += 12) TAG_SPOTS.push([dx, lv]);
    TAG_SPOTS.sort((a, b) => Math.abs(a[0]) + a[1] * 120 - (Math.abs(b[0]) + b[1] * 120));
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    hooks.push(() => {
      camera.updateMatrixWorld();
      const hr = host.getBoundingClientRect();
      const blocks = avoid().map((b) => ({ left: b.left - hr.left - 8, right: b.right - hr.left + 8, top: b.top - hr.top - 8, bottom: b.bottom - hr.top + 8 }));
      const nearZ = (camera.position.z >= 0 ? 1 : -1) * (Wt / 2);
      const placed = [];
      for (const [k, t] of Object.entries(tags)) {
        const w = t.el.offsetWidth || 150, h = t.el.offsetHeight || 46;
        const top = project(t.x, deckH + T.height + 46, 0), anchor = project(t.x, r, nearZ);
        // Nearest free spot to the spot above the axle: slide sideways, or stack a level up, so a tag
        // never sits under a panel or on another tag.
        const W = host.clientWidth, H = host.clientHeight;
        const at = (dx, lv) => ({ left: top.x - w / 2 + dx, right: top.x + w / 2 + dx, top: top.y - h - lv * (h + 10), bottom: top.y - lv * (h + 10) });
        const free = (bx) => bx.left >= 8 && bx.right <= W - 8 && bx.top >= 8 && bx.bottom <= H - 8 && ![...blocks, ...placed].some((o) => overlap(bx, o));
        const box = TAG_SPOTS.map(([dx, lv]) => at(dx, lv)).find(free) ?? at(0, 0);
        placed.push({ ...box, left: box.left - 6, right: box.right + 6 });
        t.el.style.transform = `translate(${box.left}px, ${box.top}px)`;
        t.el.style.visibility = top.behind ? "hidden" : "visible";
        t.line = [box.left + w / 2, box.bottom, anchor.x, anchor.y];
      }
      svg.innerHTML = Object.values(tags).map((t) => t.line ? `<line x1="${t.line[0]}" y1="${t.line[1]}" x2="${t.line[2]}" y2="${t.line[3]}"/><circle cx="${t.line[2]}" cy="${t.line[3]}" r="3"/>` : "").join("");
    });

    const span = Lt + 300;
    view.span = span;
    // Nearly side-on, the whole rig between the two panels; draw far enough for the long view.
    view.theta = -0.2; view.phi = 1.17; view.dist = span * 2.35;
    view.target.set(-75, 70, 0);
    camera.far = span * 8;
    camera.updateProjectionMatrix();
    lightFor(span * 0.55);
    stopIdle();

    let palletMeshes = [];
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const tween = (ms, f) => new Promise((resolve) => {
      if (reducedMotion || ms <= 0) { f(1); draw(); resolve(); return; }
      const t0 = performance.now();
      const tick = (now) => { const t = Math.min(1, (now - t0) / ms); f(ease(t)); draw(); if (t < 1) requestAnimationFrame(tick); else resolve(); };
      requestAnimationFrame(tick);
    });
    const PALLET_ACROSS = 48;
    function palletMesh(u, x, zSide) {
      const g = new THREE.Group();
      let y = deckH;
      for (const p of u.pallets) {
        const base = boxAt(palletWood, 40, 5, 48, 0, y + 2.5, 0, g);
        base.receiveShadow = true;
        const h = Math.max(4, p.height - 5);
        const load = new THREE.Mesh(new THREE.BoxGeometry(38, h, 46), stopMat(p.stop));
        load.position.y = y + 5 + h / 2;
        load.castShadow = true; load.receiveShadow = true;
        g.add(load);
        const wrap = new THREE.Mesh(new THREE.BoxGeometry(38.6, h + 0.6, 46.6), film);
        wrap.position.copy(load.position);
        wrap.raycast = () => {};
        g.add(wrap);
        load.userData = { item: { name: `${p.desc}, stop ${p.stop}: ${p.weight.toLocaleString("en-US")} lb, ${p.height} in tall${p.stackable ? ", stackable" : ""}` } };
        meshes.push(load);
        y += p.height;
      }
      // Two pallets across: 48 in each, centered in the trailer's width.
      g.position.set(tx(x), 0, zSide * (PALLET_ACROSS / 2 + 0.5));
      g.userData.stop = u.stop;
      return g;
    }
    const api = {
      /** Positions the trailer tandem: rear axle `rear` inches behind the kingpin. */
      slider(rear) {
        tandem.position.set(kp + rear, 0, 0);
        tags.trailer.x = kp + rear - T.slider.spread / 2;
        draw();
      },
      /** Shows the plan's pallets; with animate, they go in nose first, as they would be loaded. */
      async load(rows, { animate = false, speed = 1 } = {}) {
        for (const m of palletMeshes) root.remove(m);
        palletMeshes = [];
        meshes.length = 0;
        const items = [];
        for (const r of rows) {
          if (r.left) items.push([r.left, r.x, -1]);
          if (r.right) items.push([r.right, r.x, 1]);
        }
        for (const [u, x, side] of items) {
          const m = palletMesh(u, x, side);
          root.add(m);
          palletMeshes.push(m);
          if (animate && !reducedMotion) {
            const to = m.position.x, from = tx(T.length) + 80;
            m.position.x = from;
            await tween(260 / speed, (t) => (m.position.x = from + (to - from) * t));
          }
        }
        draw();
      },
      /** Takes one stop's pallets out of the doors. */
      async unload(stopNo, { speed = 1 } = {}) {
        const out = palletMeshes.filter((m) => m.userData.stop === stopNo);
        const doors = tx(T.length) + 90;
        await Promise.all(out.map((m, i) => { const from = m.position.x; return new Promise((res) => setTimeout(() => tween(380 / speed, (t) => { m.position.x = from + (doors - from) * t; m.position.y = -t * 8; }).then(res), (i * 60) / speed)); }));
        for (const m of out) root.remove(m);
        palletMeshes = palletMeshes.filter((m) => !out.includes(m));
        draw();
      },
      /** Writes the axle loads on the tags: green, amber within 3% of the limit, red over. */
      setLoads(loads, limits) {
        const fmt = (v) => `${Math.round(v).toLocaleString("en-US")} lb`;
        for (const k of Object.keys(tagNames)) {
          const u = loads[k] / limits[k];
          const t = tags[k].el;
          t.className = `axle-tag ${u > 1.0001 ? "over" : u > 0.97 ? "near" : "ok"}`;
          t.firstChild.textContent = `${tagNames[k]}, limit ${(limits[k] / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
          t.lastChild.textContent = fmt(loads[k]);
        }
        draw();
      },
      draw,
    };
    return api;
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

  return { show, snapshot, play, stop, showCount, playDrop, live, truck, count: () => meshes.length, hideHint: () => (hint.style.opacity = 0), stopIdle };
}
