/* 스카이 메트로폴리스 — Google AI Studio(Gemini API) + Three.js 아이소메트릭 3D 도시 건설 게임
 * 구름 위 떠 있는 섬에 도로·구역을 지정하면 건물이 자랍니다. Gemini가 시장의 목표(구조화 출력)와 도시 신문을 씁니다.
 * 서버 없이 브라우저에서 Gemini REST API를 직접 호출합니다(키가 없으면 기본 목표 + 로컬 뉴스). */
import * as THREE from "three";

const $ = (s) => document.querySelector(s);
const API = "https://generativelanguage.googleapis.com/v1beta/models/";
const MODELS = ["gemini-4-neon", "gemini-4-carbon", "gemini-helium"];
const Q = new URLSearchParams(location.search);
const DEMO = Q.has("demo");
const LS = "skymetro.";
const state = {
  lang: Q.get("lang") || localStorage.getItem(LS + "lang") || "ko",
  key: localStorage.getItem(LS + "key") || "",
  model: localStorage.getItem(LS + "model") || "gemini-4-neon",
  sound: localStorage.getItem(LS + "sound") !== "off",
};
const L = () => I18N[state.lang];
const t = (k, v = {}) => String(L()[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? "");
const esc = (s = "") => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (n) => Math.round(n).toLocaleString();
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 2600); }

/* ---------- 사운드 ---------- */
let AC = null;
function beep(notes, type = "triangle", vol = 0.14) {
  if (!state.sound) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    let t0 = AC.currentTime;
    for (const [f, d] of notes) {
      const o = AC.createOscillator(), g = AC.createGain();
      o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      o.connect(g).connect(AC.destination); o.start(t0); o.stop(t0 + d + 0.02); t0 += d * 0.75;
    }
  } catch { /* 오디오 미지원 */ }
}

/* ---------- 월드 ---------- */
const N = 20, T = 2, HALF = (N * T) / 2;
const TOOLS = [
  { id: "pan", icon: "✋", cost: 0 }, { id: "road", icon: "🛣️", cost: 10 }, { id: "res", icon: "🏠", cost: 20 }, { id: "com", icon: "🏬", cost: 30 },
  { id: "ind", icon: "🏭", cost: 30 }, { id: "park", icon: "🌳", cost: 40 }, { id: "power", icon: "⚡", cost: 400 }, { id: "bulldoze", icon: "🚜", cost: 5 },
];
const POP = [0, 8, 24, 60], JC = [0, 6, 18, 45], JI = [0, 10, 25, 50], PRANGE = 7;
const inIsland = (i, j) => { const dx = i - 9.5, dz = j - 9.5, a = Math.atan2(dz, dx); return Math.hypot(dx, dz) < 8.6 + Math.sin(a * 3 + 1) * 0.7 + Math.cos(a * 5) * 0.4; };
const center = (i, j) => new THREE.Vector3(i * T - HALF + T / 2, 0, j * T - HALF + T / 2);
const tiles = [];
for (let i = 0; i < N; i++) { tiles[i] = []; for (let j = 0; j < N; j++) tiles[i][j] = { i, j, t: inIsland(i, j) ? "empty" : "void", lv: 0, powered: false, obj: null }; }
const tileAt = (i, j) => tiles[i]?.[j];
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

const canvas = $("#cv");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x9fbf8f, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.7);
sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536);
Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 120 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02; scene.add(sun, sun.target);

const matCache = new Map();
const mat = (c, o = {}) => { const k = c + JSON.stringify(o); if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0, ...o })); return matCache.get(k); };
const box = (w, h, d, m, x, y, z, parent, cast = true) => {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof m === "string" ? mat(m) : m);
  g.position.set(x, y, z); g.castShadow = cast; g.receiveShadow = true; parent.add(g); return g;
};
// 창문 텍스처(밤에 켜지는 emissiveMap)
const winTex = new Map();
function windowMat(color, floors, cols = 3, glass = false) {
  const k = color + floors + cols + glass;
  if (winTex.has(k)) return winTex.get(k);
  const c = document.createElement("canvas"); c.width = 64; c.height = 64 * Math.max(1, Math.min(floors, 4));
  const g = c.getContext("2d"), e = document.createElement("canvas"); e.width = c.width; e.height = c.height; const ge = e.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); ge.fillStyle = "#000"; ge.fillRect(0, 0, e.width, e.height);
  const fh = c.height / floors, cw = c.width / cols;
  for (let f = 0; f < floors; f++) for (let x = 0; x < cols; x++) {
    g.fillStyle = glass ? "#9fc9ff" : "#7d93b8"; g.fillRect(x * cw + cw * 0.2, f * fh + fh * 0.25, cw * 0.6, fh * 0.45);
    ge.fillStyle = ((f * 7 + x * 3) % 5) < 3 ? "#ffd98a" : "#000"; ge.fillRect(x * cw + cw * 0.2, f * fh + fh * 0.25, cw * 0.6, fh * 0.45);
  }
  const map = new THREE.CanvasTexture(c), em = new THREE.CanvasTexture(e); map.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ color, map, emissive: 0xffffff, emissiveMap: em, emissiveIntensity: 0, roughness: glass ? 0.35 : 0.75, metalness: glass ? 0.25 : 0 });
  winTex.set(k, m); return m;
}
const winMats = () => [...winTex.values()];
function tower(w, h, d, color, floors, cols, glass, parent, x = 0, z = 0, y0 = 0) {
  const side = windowMat(color, floors, cols, glass), top = mat(color);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [side, side, top, top, side, side]);
  m.position.set(x, y0 + h / 2, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
}
function treeAt(parent, x, z, s = 1) {
  box(0.12 * s, 0.4 * s, 0.12 * s, "#8d6e63", x, 0.2 * s, z, parent);
  const top = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32 * s, 0), mat(["#5cbf6a", "#76d17f", "#4fae5f"][Math.floor(rnd() * 3)], { flatShading: true }));
  top.position.set(x, 0.62 * s, z); top.castShadow = true; parent.add(top);
}

// 섬(윗면 타일 + 아래 바위)
const islandG = new THREE.Group(); scene.add(islandG);
const grassMats = ["#8fd16a", "#86ca63", "#97d873"].map((c) => mat(c));
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
  if (tiles[i][j].t === "void") continue;
  const c = center(i, j);
  const m = new THREE.Mesh(new THREE.BoxGeometry(T, 0.5, T), grassMats[(i * 3 + j * 5) % 3]);
  m.position.set(c.x, -0.25, c.z); m.receiveShadow = true; islandG.add(m);
  const edge = NB.some(([a, b]) => !tileAt(i + a, j + b) || tileAt(i + a, j + b).t === "void");
  if (edge) { const s = new THREE.Mesh(new THREE.BoxGeometry(T, 1.2, T), mat("#b98a5e")); s.position.set(c.x, -1.1, c.z); islandG.add(s); }
}
for (let k = 0; k < 26; k++) {
  const a = rnd() * Math.PI * 2, r = rnd() * 13, s = 2 + rnd() * 3.5;
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), mat(["#a47b54", "#8f6a48", "#b78c62"][k % 3], { flatShading: true }));
  const sy = 1.2 + rnd() * 0.8; rock.scale.y = sy; rock.position.set(Math.cos(a) * r * 0.8, -0.9 - s * sy - (13 - r) * 0.35 - rnd() * 1.5, Math.sin(a) * r * 0.8); islandG.add(rock);
}
// 구름
const clouds = [];
for (let k = 0; k < 16; k++) {
  const g = new THREE.Group();
  for (let q = 0; q < 5; q++) { const s = new THREE.Mesh(new THREE.SphereGeometry(1 + rnd() * 1.3, 10, 8), mat("#ffffff", { roughness: 1, transparent: true, opacity: 0.92 })); s.position.set(q * 1.4 - 3, rnd() * 0.8, rnd() * 1.2); g.add(s); }
  const a = rnd() * Math.PI * 2, r = 26 + rnd() * 22; g.position.set(Math.cos(a) * r, -6 + rnd() * 9, Math.sin(a) * r); g.scale.setScalar(0.8 + rnd() * 0.9);
  g.userData.v = 0.4 + rnd() * 0.6; scene.add(g); clouds.push(g);
}

// 타일 내용물
const ZONE_COL = { res: "#43c06d", com: "#3a8bff", ind: "#f0a020" };
const PALS = { res: ["#ffe1c2", "#ffd0d8", "#fff3b0", "#d9f0ff", "#e7dcff"], com: ["#cfe3ff", "#d7f5f0", "#e6e9f2"], ind: ["#d8d2c8", "#c9c2b5", "#e0d6c2"] };
const turbines = [], smokes = [];
function buildObj(tl) {
  if (tl.obj) { scene.remove(tl.obj); tl.obj.traverse((o) => o.geometry?.dispose()); tl.obj = null; }
  turbines.splice(0, turbines.length, ...turbines.filter((x) => x.tile !== tl));
  smokes.splice(0, smokes.length, ...smokes.filter((x) => x.tile !== tl));
  if (tl.t === "empty" || tl.t === "void") return;
  const g = new THREE.Group(), c = center(tl.i, tl.j); g.position.copy(c); scene.add(g); tl.obj = g;
  const h = (tl.i * 31 + tl.j * 17) % 97, col = (arr) => arr[h % arr.length];
  if (tl.t === "road") {
    box(T, 0.06, T, "#5b6274", 0, 0.03, 0, g, false);
    const con = NB.map(([a, b]) => tileAt(tl.i + a, tl.j + b)?.t === "road");
    NB.forEach(([a, b], k) => { if (con[k]) box(a ? 0.55 : 0.08, 0.07, b ? 0.55 : 0.08, "#f4f4f4", a * 0.6, 0.04, b * 0.6, g, false); });
    if (!con.some(Boolean)) box(0.3, 0.07, 0.3, "#f4f4f4", 0, 0.04, 0, g, false);
    return;
  }
  if (tl.t === "park") {
    box(T * 0.94, 0.08, T * 0.94, "#6fcf5f", 0, 0.04, 0, g, false);
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.16, 14), mat("#cfd8e6")); f.position.set(0.25, 0.12, 0.25); g.add(f);
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 14), mat("#6cc4ff", { roughness: 0.2 })); w.position.set(0.25, 0.21, 0.25); g.add(w);
    treeAt(g, -0.45, -0.4, 1.1); treeAt(g, 0.5, -0.45, 0.9); treeAt(g, -0.45, 0.5, 0.8);
    return;
  }
  if (tl.t === "power") {
    box(T * 0.94, 0.08, T * 0.94, "#d7dde8", 0, 0.04, 0, g, false);
    for (let k = 0; k < 3; k++) { const p = box(0.55, 0.04, 0.38, mat("#2f4a8a", { metalness: 0.4, roughness: 0.3 }), -0.45 + (k % 2) * 0.6, 0.25, -0.45 + Math.floor(k / 2) * 0.55, g); p.rotation.x = -0.5; box(0.04, 0.2, 0.04, "#8892a6", p.position.x, 0.12, p.position.z, g); }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.9, 8), mat("#f4f6fa")); pole.position.set(0.45, 0.95, 0.45); pole.castShadow = true; g.add(pole);
    const hub = new THREE.Group(); hub.position.set(0.45, 1.9, 0.55); g.add(hub);
    for (let k = 0; k < 3; k++) { const b = box(0.07, 0.8, 0.02, "#ffffff", 0, 0.4, 0, new THREE.Group()); const arm = b.parent; arm.rotation.z = (k * Math.PI * 2) / 3; hub.add(arm); }
    turbines.push({ tile: tl, hub });
    box(0.35, 0.3, 0.35, "#ffcc33", 0.45, 0.15, -0.45, g);
    return;
  }
  // 구역
  box(T * 0.96, 0.04, T * 0.96, mat(ZONE_COL[tl.t], { transparent: true, opacity: tl.lv ? 0.25 : 0.55 }), 0, 0.02, 0, g, false);
  if (!tl.lv) return;
  const lv = tl.lv;
  if (tl.t === "res") {
    if (lv === 1) { box(1.1, 0.6, 0.9, col(PALS.res), -0.1, 0.3, 0, g); const r = new THREE.Mesh(new THREE.ConeGeometry(0.85, 0.5, 4), mat(col(["#e36a5c", "#5d7fd6", "#f2a541", "#8a6fd1"]), { flatShading: true })); r.rotation.y = Math.PI / 4; r.position.set(-0.1, 0.85, 0); r.castShadow = true; g.add(r); treeAt(g, 0.6, 0.55, 0.7); }
    else if (lv === 2) { tower(1.3, 1.5, 1.1, col(PALS.res), 3, 3, false, g); box(1.4, 0.08, 1.2, "#8a8fa3", 0, 1.54, 0, g); }
    else { tower(1.1, 3.2, 1.1, col(PALS.res), 7, 3, false, g, -0.15, -0.1); box(0.8, 0.12, 0.8, "#76d17f", -0.15, 3.26, -0.1, g); tower(0.6, 1.4, 0.6, col(PALS.res), 3, 2, false, g, 0.55, 0.55); }
  } else if (tl.t === "com") {
    if (lv === 1) { tower(1.4, 0.8, 1.2, col(PALS.com), 1, 3, true, g); box(1.45, 0.08, 0.35, col(["#ff6b6b", "#ffb703", "#4cc9f0"]), 0, 0.62, 0.7, g); }
    else if (lv === 2) { tower(1.3, 2.2, 1.3, "#bcd6ff", 5, 3, true, g); box(0.9, 0.3, 0.9, "#e6e9f2", 0, 2.35, 0, g); }
    else { tower(1.2, 4.6, 1.2, "#a9c8ff", 10, 3, true, g); tower(0.8, 0.8, 0.8, "#d7e6ff", 2, 2, true, g, 0, 0, 4.6); box(0.05, 0.9, 0.05, "#e5e9f2", 0, 5.85, 0, g); }
  } else if (tl.t === "ind") {
    box(lv === 1 ? 1.2 : 1.5, 0.6 + lv * 0.25, 1.1, col(PALS.ind), -0.1, 0.3 + lv * 0.125, -0.1, g);
    box(lv === 1 ? 1.2 : 1.5, 0.12, 1.12, "#8a8fa3", -0.1, 0.62 + lv * 0.25, -0.1, g);
    for (let k = 0; k < Math.min(lv, 2) + (lv > 1 ? 0 : -1) + 1; k++) {
      const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 1 + lv * 0.4, 10), mat("#b55d4c")); ch.position.set(0.55, (1 + lv * 0.4) / 2, -0.45 + k * 0.5); ch.castShadow = true; g.add(ch);
      if (lv >= 2) { const puffs = [0, 1, 2].map(() => { const p = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mat("#d9d9d9", { transparent: true, opacity: 0.7, roughness: 1 })); g.add(p); return p; }); smokes.push({ tile: tl, puffs, x: 0.55, z: -0.45 + k * 0.5, y: 1 + lv * 0.4, k }); }
    }
    box(0.5, 0.3, 0.4, "#5b6274", -0.4, 0.15, 0.6, g);
  }
}
function refreshRoads(i, j) { for (const [a, b] of [[0, 0], ...NB]) { const tl = tileAt(i + a, j + b); if (tl?.t === "road") buildObj(tl); } }

// 커서
const cursor = new THREE.Mesh(new THREE.BoxGeometry(T, 0.08, T), new THREE.MeshBasicMaterial({ color: 0x3a7bff, transparent: true, opacity: 0.35 }));
cursor.visible = false; scene.add(cursor);
const rangeRing = new THREE.Mesh(new THREE.RingGeometry(PRANGE * T - 0.15, PRANGE * T, 64), new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
rangeRing.rotation.x = -Math.PI / 2; rangeRing.visible = false; scene.add(rangeRing);

// 자동차
const cars = [];
const carGeo = new THREE.BoxGeometry(0.34, 0.2, 0.2);
function syncCars() {
  const roads = []; for (const r of tiles) for (const tl of r) if (tl.t === "road") roads.push(tl);
  const want = Math.min(36, Math.floor(roads.length / 3));
  while (cars.length > want) scene.remove(cars.pop().m);
  while (cars.length < want && roads.length) {
    const at = roads[Math.floor(Math.random() * roads.length)];
    const m = new THREE.Mesh(carGeo, mat(["#ff5d5d", "#ffd166", "#ffffff", "#4cc9f0", "#9b5de5", "#2b2d42"][cars.length % 6])); m.castShadow = true; scene.add(m);
    cars.push({ m, a: at, b: at, k: 1, v: 0.9 + Math.random() * 0.6 });
  }
  for (const c of cars) if (c.a.t !== "road" || c.b.t !== "road") { const at = roads[Math.floor(Math.random() * roads.length)]; c.a = c.b = at; c.k = 1; }
}
function moveCars(dt) {
  for (const c of cars) {
    c.k += dt * c.v;
    if (c.k >= 1) {
      const opts = NB.map(([a, b]) => tileAt(c.b.i + a, c.b.j + b)).filter((x) => x?.t === "road");
      const fwd = opts.filter((x) => x !== c.a);
      const nx = (fwd.length ? fwd : opts)[Math.floor(Math.random() * (fwd.length || opts.length || 1))] || c.b;
      c.a = c.b; c.b = nx; c.k = 0;
    }
    const pa = center(c.a.i, c.a.j), pb = center(c.b.i, c.b.j), dx = pb.x - pa.x, dz = pb.z - pa.z;
    const p = pa.lerp(pb, c.k), len = Math.hypot(dx, dz) || 1;
    c.m.position.set(p.x + (-dz / len) * 0.35, 0.16, p.z + (dx / len) * 0.35);
    if (len > 0.01) c.m.rotation.y = Math.atan2(-dz, dx);
  }
}

/* ---------- 게임 상태 · 시뮬레이션 ---------- */
const G = { running: false, day: 1, money: 3000, flow: 0, pop: 0, jobsC: 0, jobsI: 0, happy: 50, dR: 0, dC: 0, dI: 0, speed: 1, acc: 0, clock: 8, tool: "road", unpowered: 0,
  counts: { parks: 0, power: 0, roads: 0, towers: 0 }, goals: [], goalSrc: "local", goalRound: 0, events: [], city: "", news: [] };
function near(i, j, r, pred) { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { if (a * a + b * b > r * r) continue; const tl = tileAt(i + a, j + b); if (tl && pred(tl)) return true; } return false; }
function computePower() {
  const plants = []; for (const r of tiles) for (const tl of r) if (tl.t === "power") plants.push(tl);
  let un = 0;
  for (const r of tiles) for (const tl of r) {
    tl.powered = plants.some((p) => (p.i - tl.i) ** 2 + (p.j - tl.j) ** 2 <= PRANGE * PRANGE);
    if (["res", "com", "ind"].includes(tl.t) && !tl.powered) un++;
  }
  G.unpowered = un;
}
function stats() {
  let pop = 0, jc = 0, ji = 0, parks = 0, power = 0, roads = 0, towers = 0, hs = 0, hn = 0;
  for (const r of tiles) for (const tl of r) {
    if (tl.t === "res") { pop += POP[tl.lv]; if (tl.lv) { let h = 58; if (near(tl.i, tl.j, 3, (x) => x.t === "park")) h += 18; if (near(tl.i, tl.j, 3, (x) => x.t === "ind" && x.lv > 0)) h -= 22; if (!tl.powered) h -= 25; hs += h * tl.lv; hn += tl.lv; } }
    if (tl.t === "com") jc += JC[tl.lv]; if (tl.t === "ind") ji += JI[tl.lv];
    if (tl.t === "park") parks++; if (tl.t === "power") power++; if (tl.t === "road") roads++; if (tl.lv === 3) towers++;
  }
  const emp = pop ? clamp((jc + ji) / (pop * 0.55), 0, 1.3) : 1;
  G.pop = pop; G.jobsC = jc; G.jobsI = ji;
  G.happy = hn ? clamp(Math.round(hs / hn + (emp - 0.8) * 25), 0, 100) : 50;
  G.counts = { parks, power, roads, towers };
  G.dR = clamp(((jc + ji) - pop * 0.55) * 0.6 + 25, -100, 100);
  G.dC = clamp((pop * 0.3 - jc) * 0.8 + 10, -100, 100);
  G.dI = clamp((pop * 0.35 - ji) * 0.8 + 15, -100, 100);
}
function simDay() {
  G.day++;
  computePower(); stats();
  for (const r of tiles) for (const tl of r) {
    if (!["res", "com", "ind"].includes(tl.t)) continue;
    const road = NB.some(([a, b]) => tileAt(tl.i + a, tl.j + b)?.t === "road");
    const d = tl.t === "res" ? G.dR : tl.t === "com" ? G.dC : G.dI;
    if (!road || !tl.powered) continue;
    let p = 0.03 + d / 1400;
    if (tl.t !== "ind" && near(tl.i, tl.j, 3, (x) => x.t === "park")) p += 0.025;
    if (tl.t === "res" && near(tl.i, tl.j, 3, (x) => x.t === "ind" && x.lv > 0)) p -= 0.025;
    if (tl.lv === 0) p += 0.06;
    if (tl.lv === 2) p *= G.happy < 40 || d < 0 ? 0.1 : 0.45;
    if (tl.lv < 3 && Math.random() < p) { tl.lv++; buildObj(tl); }
    else if (tl.lv > 1 && d < -45 && Math.random() < 0.04) { tl.lv--; buildObj(tl); }
  }
  stats();
  const income = G.pop * 0.05 + G.jobsC * 0.06 + G.jobsI * 0.05, upkeep = G.counts.roads * 0.12 + G.counts.power * 4 + G.counts.parks * 0.4;
  G.flow = income - upkeep; G.money += G.flow;
  checkGoals();
  for (const m of [100, 500, 1000, 2000]) if (G.pop >= m && !G.events.includes("pop" + m)) G.events.push("pop" + m);
  if (G.day % 30 === 0) localTicker();
  if (G.day % 10 === 0) save2();
}

/* ---------- 건설 ---------- */
function canPlace(tl, tool) {
  if (!tl || tl.t === "void") return false;
  if (tool === "bulldoze") return tl.t !== "empty";
  if (tool === "pan") return false;
  return tl.t === "empty" || (["res", "com", "ind"].includes(tool) && ["res", "com", "ind"].includes(tl.t) && tl.t !== tool && tl.lv === 0);
}
function place(i, j, tool = G.tool, quiet = false) {
  const tl = tileAt(i, j), def = TOOLS.find((x) => x.id === tool);
  if (!canPlace(tl, tool)) { if (!quiet) toast(t("cantBuild")); return false; }
  if (G.money < def.cost) { if (!quiet) toast(t("noMoney")); return false; }
  G.money -= def.cost;
  if (tool === "bulldoze") { tl.t = "empty"; tl.lv = 0; beep([[140, 0.12]], "sawtooth", 0.08); }
  else { tl.t = tool; tl.lv = 0; beep([[520 + (i + j) % 5 * 40, 0.05]], "square", 0.05); }
  buildObj(tl); refreshRoads(i, j);
  if (tool === "power") { computePower(); G.events.push("power"); }
  if (tool === "road" || tool === "bulldoze") syncCars();
  if (["res", "com", "ind"].includes(tool) && !quiet) {
    computePower();
    if (!NB.some(([a, b]) => tileAt(i + a, j + b)?.t === "road")) tip(t("needRoad")); else if (!tl.powered) tip(t("noPower"));
  }
  stats(); hud(); return true;
}
function tip(msg) { const el = $("#tip"); el.textContent = msg; el.classList.add("on"); clearTimeout(tip.h); tip.h = setTimeout(() => el.classList.remove("on"), 2200); }

/* ---------- 샘플 도시 ---------- */
function clearCity() { for (const r of tiles) for (const tl of r) if (tl.t !== "void") { tl.t = "empty"; tl.lv = 0; buildObj(tl); } }
function sampleCity() {
  clearCity(); seed = 42;
  const set = (i, j, ty, lv = 0) => { const tl = tileAt(i, j); if (tl && tl.t !== "void") { tl.t = ty; tl.lv = lv; } };
  for (let k = 0; k < N; k++) { set(k, 6, "road"); set(k, 12, "road"); set(5, k, "road"); set(10, k, "road"); set(15, k, "road"); }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const tl = tiles[i][j]; if (tl.t !== "empty") continue;
    const road = NB.some(([a, b]) => tileAt(i + a, j + b)?.t === "road");
    if (!road) { if (rnd() < 0.35) tl.t = "park"; continue; }
    const z = i < 5 ? "res" : i < 10 ? (j < 12 ? "com" : "res") : i < 15 ? (j > 12 ? "ind" : "res") : "ind";
    tl.t = z; tl.lv = Math.floor(rnd() * (z === "com" && i > 6 && i < 10 && j > 6 && j < 12 ? 3.6 : 2.6));
  }
  set(8, 9, "power"); set(12, 3, "power"); set(3, 9, "park"); set(4, 10, "park"); set(12, 9, "park"); set(13, 15, "park");
  for (const r of tiles) for (const tl of r) buildObj(tl);
  G.money = 2500; G.day = 1;
}

/* ---------- Gemini ---------- */
async function gemini(text, schema, temperature = 0.9) {
  if (!state.key) throw new Error(t("needKey"));
  const body = { contents: [{ role: "user", parts: [{ text }] }], generationConfig: { temperature } };
  if (schema) Object.assign(body.generationConfig, { responseMimeType: "application/json", responseSchema: schema });
  const r = await fetch(API + encodeURIComponent(state.model) + ":generateContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": state.key }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || r.statusText);
  const out = j.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  return schema ? JSON.parse(out) : out;
}
const METRICS = ["population", "jobs", "happiness", "money", "parks", "power", "roads", "towers"];
const GOAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    speech: { type: "STRING", description: "시장의 2문장 연설" },
    goals: { type: "ARRAY", minItems: 3, maxItems: 3, items: { type: "OBJECT", properties: {
      title: { type: "STRING" }, description: { type: "STRING" },
      metric: { type: "STRING", enum: METRICS }, target: { type: "NUMBER" }, reward: { type: "NUMBER", description: "보상 자금 200~3000" },
    }, required: ["title", "description", "metric", "target", "reward"] } },
  },
  required: ["speech", "goals"],
};
const NEWS_SCHEMA = {
  type: "OBJECT",
  properties: {
    headlines: { type: "ARRAY", minItems: 3, maxItems: 3, items: { type: "OBJECT", properties: { title: { type: "STRING" }, body: { type: "STRING" }, tone: { type: "STRING", enum: ["good", "bad", "neutral"] } }, required: ["title", "body", "tone"] } },
    mayorTip: { type: "STRING" },
  },
  required: ["headlines", "mayorTip"],
};
const metricVal = (m) => ({ population: G.pop, jobs: G.jobsC + G.jobsI, happiness: G.happy, money: G.money, parks: G.counts.parks, power: G.counts.power, roads: G.counts.roads, towers: G.counts.towers }[m] ?? 0);
function snapshot() {
  return { city: G.city, day: G.day, funds: Math.round(G.money), dailyCashflow: +G.flow.toFixed(1), population: G.pop, jobsCommercial: G.jobsC, jobsIndustrial: G.jobsI, happiness: G.happy,
    demand: { residential: Math.round(G.dR), commercial: Math.round(G.dC), industrial: Math.round(G.dI) }, unpoweredZones: G.unpowered, ...G.counts, recentEvents: G.events.slice(-6),
    completedGoals: G.goals.filter((g) => g.done).map((g) => g.title) };
}
function setGoals(list, src) {
  G.goals = list.slice(0, 3).map((g) => ({ title: String(g.title), description: String(g.description), metric: METRICS.includes(g.metric) ? g.metric : "population",
    target: Math.max(1, Math.round(+g.target || 1)), reward: clamp(Math.round(+g.reward || 300), 100, 3000), done: false }));
  G.goalSrc = src; renderGoals();
}
async function genGoals() {
  if (DEMO) { setGoals(L().demoGoals.goals, "demo"); toast(L().demoGoals.speech); return; }
  if (!state.key) {
    G.goalRound++;
    const base = G.goalRound % 2 ? L().localGoals2 : L().localGoals, mul = 1 + Math.floor(G.goalRound / 2);
    setGoals(base.map((g) => ({ ...g, target: g.metric === "happiness" ? g.target : g.target * mul })), "local"); toast(t("needKey")); return;
  }
  const btn = $("#goalBtn"); btn.disabled = true; $("#goals").innerHTML = `<div class="goal muted">${t("genGoals")}</div>`;
  try {
    const r = await gemini(`당신은 구름 위 떠 있는 섬 도시의 시장 비서실장입니다. 아래 도시 현황(JSON)을 보고 이번 분기 시장의 목표 3개를 정하세요.
- 각 목표는 metric(${METRICS.join(", ")}) 중 하나와 target(현재 값보다 높고, 30~60일 안에 달성 가능한 값)을 가집니다.
- 목표끼리 서로 다른 metric을 쓰고, 도시의 약점(수요 막대·정전·행복도)을 보완하는 방향으로.
- title은 짧고 재치 있게, description은 1문장. reward는 난이도에 비례해 200~3000.
- speech는 시민에게 하는 2문장 연설. 모든 텍스트는 ${t("lang")}로.
현황: ${JSON.stringify(snapshot())}`, GOAL_SCHEMA, 0.9);
    setGoals(r.goals, "ai"); toast(r.speech || t("goalsReady", { n: 3 }));
  } catch (e) { toast(`${t("fail")}: ${e.message}`); renderGoals(); }
  btn.disabled = false;
}
function checkGoals() {
  let changed = false;
  for (const g of G.goals) if (!g.done && metricVal(g.metric) >= g.target) {
    g.done = true; changed = true; G.money += g.reward; G.events.push("goal:" + g.title);
    toast(t("goalDone", { t: g.title, r: fmt(g.reward) })); beep([[523, 0.1], [659, 0.1], [784, 0.1], [1046, 0.25]], "triangle", 0.16);
  }
  if (changed) { renderGoals(); if (G.goals.every((g) => g.done)) setTimeout(() => toast(t("allDone")), 2800); }
}
function localNews() {
  const s = snapshot(), lines = [];
  lines.push({ title: G.pop >= 100 ? t("lnPop", { p: fmt(G.pop) }) : t("lnPopLow"), body: "", tone: G.pop >= 100 ? "good" : "neutral" });
  const diff = G.jobsC + G.jobsI - Math.round(G.pop * 0.55);
  lines.push({ title: t("lnJobs", { j: fmt(G.jobsC + G.jobsI), d: t(diff >= 0 ? "lnMore" : "lnLess") }), body: "", tone: "neutral" });
  lines.push({ title: G.happy >= 60 ? t("lnHappyHi", { h: G.happy }) : t("lnHappyLo", { h: G.happy }), body: "", tone: G.happy >= 60 ? "good" : "bad" });
  lines.push({ title: s.unpoweredZones ? t("lnPower", { n: s.unpoweredZones }) : t("lnPowerOk"), body: "", tone: s.unpoweredZones ? "bad" : "good" });
  lines.push({ title: t("lnMoney", { m: fmt(G.money) }), body: "", tone: "neutral" });
  return { headlines: lines, mayorTip: t("lnTip") };
}
function localTicker() { setTicker(localNews().headlines); }
function setTicker(list) {
  G.news = list;
  $("#ticker").innerHTML = list.map((h) => `<span><b>${h.tone === "good" ? "▲" : h.tone === "bad" ? "▼" : "●"}</b>${esc(h.title)}</span>`).join("");
  const el = $("#ticker"); el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
}
function showPaper(n, src) {
  $("#paperName").textContent = t("paper").toUpperCase() + (src === "ai" ? " · GEMINI" : src === "demo" ? " · DEMO" : "");
  $("#paperDate").textContent = `${G.city} · ${t("day", { n: G.day })}`;
  $("#paperBody").innerHTML = n.headlines.map((h) => `<div class="art ${esc(h.tone)}"><h4>${esc(h.title)}</h4>${h.body ? `<p>${esc(h.body)}</p>` : ""}</div>`).join("") + `<div class="mayor"><b>${t("mayorSays")}:</b> ${esc(n.mayorTip)}</div>`;
  $("#newsDlg").showModal(); setTicker(n.headlines);
}
async function genNews() {
  if (DEMO) { showPaper(L().demoNews, "demo"); return; }
  if (!state.key) { showPaper(localNews(), "local"); toast(t("needKey")); return; }
  const btn = $("#newsBtn"); btn.disabled = true; toast(t("genNews"));
  try {
    const r = await gemini(`당신은 구름 위 섬 도시 '${G.city}'의 신문 「${t("paper")}」 편집장입니다. 아래 도시 현황(JSON)을 근거로 오늘 자 기사 3개를 쓰세요.
- 숫자(인구·일자리·행복도·자금·정전 구역·수요)를 기사에 자연스럽게 인용하고, 좋은 소식·나쁜 소식·중립을 섞으세요(tone).
- title은 헤드라인, body는 2문장. 가상의 시민 인용 1개 정도 포함 가능. 실존 인물·브랜드 금지.
- mayorTip은 현황에 맞춘 구체적인 다음 행동 조언 1문장. 모든 텍스트는 ${t("lang")}로.
현황: ${JSON.stringify(snapshot())}`, NEWS_SCHEMA, 0.95);
    showPaper(r, "ai");
  } catch (e) { toast(`${t("fail")}: ${e.message}`); }
  btn.disabled = false;
}

/* ---------- HUD ---------- */
function hud() {
  $("#cityName").textContent = G.city; $("#hDay").textContent = t("day", { n: G.day });
  $("#hMoney").textContent = fmt(G.money);
  const f = $("#hFlow"); f.textContent = (G.flow >= 0 ? "+" : "") + G.flow.toFixed(0); f.className = G.flow >= 0 ? "up" : "dn";
  $("#hPop").textContent = fmt(G.pop); $("#hJobs").textContent = fmt(G.jobsC + G.jobsI); $("#hHappy").textContent = G.happy;
  for (const [k, v] of [["dR", G.dR], ["dC", G.dC], ["dI", G.dI]]) { const b = $("#" + k), h = Math.abs(v) / 100 * 50; b.style.height = h + "%"; b.style.top = v >= 0 ? (50 - h) + "%" : "50%"; b.style.opacity = v >= 0 ? 1 : 0.45; }
  document.querySelectorAll(".goal[data-k]").forEach((el) => {
    const g = G.goals[+el.dataset.k]; if (!g) return; const v = metricVal(g.metric);
    el.querySelector(".pb i").style.width = clamp((v / g.target) * 100, 0, 100) + "%";
    el.querySelector(".cur").textContent = `${fmt(Math.min(v, g.target))} / ${fmt(g.target)}`;
  });
}
function renderGoals() {
  $("#goalSrc").textContent = t(G.goalSrc === "ai" ? "srcAI" : G.goalSrc === "demo" ? "srcDemo" : "srcLocal");
  $("#goals").innerHTML = G.goals.map((g, k) => `<div class="goal${g.done ? " done" : ""}" data-k="${k}"><b>${esc(g.title)}</b><small>${esc(g.description)}</small><div class="pb"><i></i></div><div class="meta"><span>${esc(L().metric[g.metric] || g.metric)} <span class="cur"></span></span><span>${t("reward")} +${fmt(g.reward)}</span></div></div>`).join("");
  hud();
}
function renderTools() {
  $("#toolbar").innerHTML = TOOLS.map((x, k) => `<button data-tool="${x.id}" class="${G.tool === x.id ? "on" : ""}" title="${k}"><i>${x.icon}</i>${esc(L().tools[x.id] || "✋")}<small>${x.cost ? x.cost : "—"}</small></button>`).join("");
  $("#toolbar").querySelectorAll("button").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
}
function setTool(id) {
  G.tool = id; renderTools();
  const h = { road: "hintRoad", res: "hintZone", com: "hintZone", ind: "hintZone", power: "hintPower", park: "hintPark", bulldoze: "hintBull" }[id];
  if (h) tip(t(h));
}

/* ---------- 카메라 · 입력 ---------- */
const camT = new THREE.Vector3(0, 0, 0);
let rot = 0, rotTarget = 0, zoom = 17, hover = null;
const keys = new Set();
function resize() {
  const w = innerWidth, h = innerHeight, a = w / h;
  renderer.setSize(w, h, false);
  const z = a < 0.8 ? zoom * 1.25 : zoom;
  Object.assign(camera, { left: -z * a, right: z * a, top: z, bottom: -z }); camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
function pick(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  const i = Math.floor((hit.x + HALF) / T), j = Math.floor((hit.z + HALF) / T);
  return tileAt(i, j) || null;
}
let drag = null;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (!G.running) return;
  canvas.setPointerCapture?.(e.pointerId);
  const panMode = e.button === 2 || e.button === 1 || G.tool === "pan";
  drag = { pan: panMode, x: e.clientX, y: e.clientY, last: null };
  if (!panMode) { const tl = pick(e.clientX, e.clientY); if (tl) { place(tl.i, tl.j, G.tool); drag.last = tl; } }
});
canvas.addEventListener("pointermove", (e) => {
  if (!G.running) return;
  const tl = pick(e.clientX, e.clientY); hover = tl;
  if (!drag) return;
  if (drag.pan) { panBy(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  if (tl && tl !== drag.last && G.tool !== "power") { place(tl.i, tl.j, G.tool, true); drag.last = tl; }
});
for (const ev of ["pointerup", "pointercancel"]) canvas.addEventListener(ev, () => (drag = null));
canvas.addEventListener("pointerleave", () => (hover = null));
canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom = clamp(zoom * (e.deltaY > 0 ? 1.1 : 0.9), 8, 30); resize(); }, { passive: false });
function panBy(dx, dy) {
  const s = (camera.right - camera.left) / innerWidth;
  const a = rot + Math.PI / 4, fx = -Math.cos(a), fz = -Math.sin(a), rx = -fz, rz = fx;
  camT.x += (-dx * rx * 1 + dy * fx * 1.4) * s; camT.z += (-dx * rz + dy * fz * 1.4) * s;
  camT.x = clamp(camT.x, -HALF, HALF); camT.z = clamp(camT.z, -HALF, HALF);
}
addEventListener("keydown", (e) => {
  if (e.target.closest?.("input,select,textarea") || !G.running) return;
  const k = e.code;
  if (k === "KeyQ") rotTarget -= Math.PI / 2; else if (k === "KeyE") rotTarget += Math.PI / 2;
  else if (/^Digit[0-7]$/.test(k)) setTool(TOOLS[+k.slice(5)].id);
  else if (k === "Space") { e.preventDefault(); setSpeed(G.speed ? 0 : 1); }
  else if (k === "Equal" || k === "NumpadAdd") { zoom = clamp(zoom * 0.9, 8, 30); resize(); }
  else if (k === "Minus" || k === "NumpadSubtract") { zoom = clamp(zoom * 1.1, 8, 30); resize(); }
  else keys.add(k);
});
addEventListener("keyup", (e) => keys.delete(e.code));
function setSpeed(s) { G.speed = s; document.querySelectorAll(".speed [data-sp]").forEach((b) => b.classList.toggle("on", +b.dataset.sp === s)); }
document.querySelectorAll(".speed [data-sp]").forEach((b) => (b.onclick = () => setSpeed(+b.dataset.sp)));
$("#rotL").onclick = () => (rotTarget -= Math.PI / 2); $("#rotR").onclick = () => (rotTarget += Math.PI / 2);

/* ---------- 루프 ---------- */
const skyDay = new THREE.Color("#8ec5ff"), skyNight = new THREE.Color("#1b2550"), skyDusk = new THREE.Color("#ffb38a"), tmpC = new THREE.Color();
function step(dt) {
  if (G.running && G.speed) {
    G.acc += dt * G.speed; G.clock = (G.clock + dt * G.speed * 0.5) % 24;
    while (G.acc >= 1) { G.acc -= 1; simDay(); }
  }
  const pan = 14 * dt;
  if (keys.has("KeyW") || keys.has("ArrowUp")) panBy(0, pan / ((camera.right - camera.left) / innerWidth) * 0.6);
  if (keys.has("KeyS") || keys.has("ArrowDown")) panBy(0, -pan / ((camera.right - camera.left) / innerWidth) * 0.6);
  if (keys.has("KeyA") || keys.has("ArrowLeft")) panBy(pan / ((camera.right - camera.left) / innerWidth), 0);
  if (keys.has("KeyD") || keys.has("ArrowRight")) panBy(-pan / ((camera.right - camera.left) / innerWidth), 0);
  rot += (rotTarget - rot) * Math.min(1, dt * 6);
  const a = rot + Math.PI / 4;
  camera.position.set(camT.x + Math.cos(a) * 40, camT.y + 42, camT.z + Math.sin(a) * 40); camera.lookAt(camT);
  // 낮·밤
  const hr = G.clock, day = clamp(Math.sin(((hr - 6) / 24) * Math.PI * 2) * 1.6 + 0.3, 0, 1), dusk = Math.max(0, 1 - Math.abs(hr - 18.5) / 2) + Math.max(0, 1 - Math.abs(hr - 6) / 1.5) * 0.6;
  tmpC.copy(skyNight).lerp(skyDay, day).lerp(skyDusk, clamp(dusk, 0, 0.6));
  document.body.style.background = `linear-gradient(180deg, #${tmpC.getHexString()}, #${tmpC.clone().lerp(new THREE.Color("#ffffff"), 0.45).getHexString()})`;
  sun.intensity = 0.25 + day * 1.5; hemi.intensity = 0.45 + day * 0.7;
  sun.color.set(dusk > 0.3 ? "#ffd0a0" : "#ffffff");
  const sa = ((hr - 6) / 12) * Math.PI;
  sun.position.set(camT.x + Math.cos(sa) * 30, 20 + Math.max(0, Math.sin(sa)) * 30, camT.z + 18); sun.target.position.copy(camT);
  const night = clamp(1 - day * 1.4, 0, 1);
  for (const m of winMats()) m.emissiveIntensity = night * 1.1;
  // 애니메이션
  for (const tb of turbines) tb.hub.rotation.z += dt * 3;
  for (const s of smokes) s.puffs.forEach((p, q) => { const k = ((performance.now() / 1000) * 0.5 + q / 3 + s.k * 0.17) % 1; p.position.set(s.x + k * 0.4, s.y + k * 1.6, s.z); p.scale.setScalar(0.6 + k * 1.4); p.material.opacity = 0.75 * (1 - k); });
  for (const c of clouds) { c.position.x += c.userData.v * dt; if (c.position.x > 50) c.position.x = -50; }
  moveCars(dt * (G.speed || 0.0001) * 1.4);
  // 커서
  if (hover && G.running && G.tool !== "pan") {
    cursor.visible = true; cursor.position.copy(center(hover.i, hover.j)).setY(0.08);
    cursor.material.color.set(canPlace(hover, G.tool) ? (G.tool === "bulldoze" ? 0xff6b6b : 0x3a7bff) : 0xff3b3b);
    rangeRing.visible = G.tool === "power"; rangeRing.position.copy(cursor.position).setY(0.1);
  } else { cursor.visible = false; rangeRing.visible = false; }
}
let last = performance.now(), hudT = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  step(dt); renderer.render(scene, camera);
  if ((hudT += dt) > 0.25) { hudT = 0; if (G.running) hud(); }
  requestAnimationFrame(loop);
}

/* ---------- 화면 흐름 ---------- */
function begin(kind) {
  G.city = $("#cityIn").value.trim() || t("defaultCity");
  if (kind === "sample") sampleCity();
  else if (kind === "empty") { clearCity(); G.money = 3000; G.day = 1; }
  for (const r of tiles) for (const tl of r) buildObj(tl);
  G.running = true; G.clock = kind === "load" ? G.clock : 9;
  $("#startScr").hidden = true; $("#hud").hidden = false;
  computePower(); stats(); syncCars();
  if (!G.goals.length) { if (DEMO) setGoals(L().demoGoals.goals, "demo"); else setGoals(L().localGoals, "local"); }
  renderGoals(); renderTools(); localTicker(); hud();
  beep([[392, 0.1], [523, 0.1], [659, 0.16]]);
}
function applyLang() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $("#langBtn").textContent = state.lang === "ko" ? "EN" : "한국어";
  $("#soundBtn").textContent = state.sound ? "🔊" : "🔇";
  renderTools(); if (G.running) { renderGoals(); localTicker(); }
}
// 저장 포맷: 타입 한 글자 + 레벨
function encodeType(tl) { return { empty: "e", road: "r", res: "h", com: "c", ind: "i", park: "p", power: "w" }[tl.t]; }
function save2() {
  try { localStorage.setItem(LS + "save", JSON.stringify({ v: 2, city: G.city, day: G.day, money: G.money, clock: G.clock, goals: G.goals, goalSrc: G.goalSrc, events: G.events.slice(-20),
    grid: tiles.map((r) => r.map((tl) => (tl.t === "void" ? "" : encodeType(tl) + tl.lv)).join(",")) })); } catch { /* 무시 */ }
}
function load2() {
  const s = JSON.parse(localStorage.getItem(LS + "save") || "null"); if (!s || s.v !== 2) return false;
  const dec = { e: "empty", r: "road", h: "res", c: "com", i: "ind", p: "park", w: "power" };
  s.grid.forEach((row, i) => row.split(",").forEach((c, j) => { const tl = tiles[i][j]; if (tl.t === "void" || !c) return; tl.t = dec[c[0]] || "empty"; tl.lv = +c.slice(1) || 0; }));
  Object.assign(G, { city: s.city, day: s.day, money: s.money, clock: s.clock, goals: s.goals || [], goalSrc: s.goalSrc || "local", events: s.events || [] });
  return true;
}

function openKey() {
  $("#keyIn").value = state.key;
  const known = MODELS.includes(state.model);
  $("#modelSel").value = known ? state.model : "custom"; $("#modelIn").value = known ? "" : state.model; $("#customWrap").hidden = known;
  $("#keyDlg").showModal();
}
$("#modelSel").onchange = () => { $("#customWrap").hidden = $("#modelSel").value !== "custom"; };
$("#keyBtn").onclick = openKey;
$("#keySave").onclick = () => {
  state.key = $("#keyIn").value.trim();
  state.model = $("#modelSel").value === "custom" ? ($("#modelIn").value.trim() || "gemini-4-neon") : $("#modelSel").value;
  localStorage.setItem(LS + "key", state.key); localStorage.setItem(LS + "model", state.model); toast(t("saved"));
};
$("#langBtn").onclick = () => { state.lang = state.lang === "ko" ? "en" : "ko"; localStorage.setItem(LS + "lang", state.lang); applyLang(); };
$("#soundBtn").onclick = () => { state.sound = !state.sound; localStorage.setItem(LS + "sound", state.sound ? "on" : "off"); applyLang(); };
$("#sampleBtn").onclick = () => begin("sample");
$("#emptyBtn").onclick = () => begin("empty");
$("#loadBtn").onclick = () => { if (load2()) begin("load"); };
$("#goalBtn").onclick = genGoals;
$("#newsBtn").onclick = genNews;
addEventListener("beforeunload", () => { if (G.running) save2(); });

// 스크린샷·녹화·테스트용 훅
window.__sky = { G, tiles, place, setTool, setSpeed, begin, simDay, genGoals, genNews, hud, step, render: () => renderer.render(scene, camera), center, camT,
  tileScreen: (i, j) => { const v = center(i, j).project(camera); return [Math.round((v.x + 1) / 2 * innerWidth), Math.round((1 - v.y) / 2 * innerHeight)]; },
  setZoom: (z) => { zoom = z; resize(); }, rotate: (d) => (rotTarget += d * Math.PI / 2), save: save2 };

resize(); applyLang();
if (Q.get("lang") === "en" || state.lang === "en") $("#cityIn").placeholder = t("cityPh");
if (localStorage.getItem(LS + "save") && JSON.parse(localStorage.getItem(LS + "save")).v === 2) $("#loadBtn").hidden = false;
if (DEMO) { $("#demoBadge").hidden = false; }
// 시작 화면 배경: 샘플 도시를 미리 보여 줌
sampleCity(); computePower(); stats(); syncCars();
requestAnimationFrame(loop);
