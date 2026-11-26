// Build view: a small flat voxel world edited by hand. The index fingertip steers a cursor over the
// view like a mouse and a ray from the camera finds the block face under it. Pinch thumb and index
// to place a block on that face, make a fist to break the block, show ✌️ to change colour. While a
// gesture forms the cursor freezes where it was just before, so curling fingers does not knock it
// off target, and each gesture acts once: the hand has to relax before the next. With a mouse,
// click to place and right-click to break.
import * as THREE from "three";
import { createView } from "./view.js";

const SIZE = 16;             // the world is SIZE × SIZE columns, centred on the origin
const HEIGHT = 12;           // blocks per column at most
const COLORS = [0x7cb342, 0x8d6e63, 0x9e9e9e, 0xc68642, 0xe53935, 0x42a5f5, 0xfafafa, 0xfdd835];
const CURSOR_GAIN = 1.6;     // the middle 1/1.6 of the camera image spans the whole view
const CURSOR_SMOOTHING = 14; // easing rate per second
const LOOKBACK_MS = 200;     // a gesture aims where the cursor was this long before it formed
const HOLD_FRAMES = 2;       // detections a gesture must persist for before it acts
const LOST_MS = 600;         // hide the cursor when no hand has been seen for this long
// Thumb tip to index tip over palm length, as in avatar.js.
const PINCH_ON = 0.3, PINCH_OFF = 0.45;
const STORAGE_KEY = "voxels";

const container = document.getElementById("voxel3d");
const status = document.getElementById("voxel3d-status");
const mirrorToggle = document.getElementById("voxel-mirror");
const swatch = document.getElementById("voxel-colour");
const { renderer, scene, camera, controls } = createView(container, {
  camera: [0, 12, 16], target: [0, 0, 0], sun: [6, 14, 8],
  shadow: { left: -12, right: 12, top: 12, bottom: -12 }, fog: [24, 44],
  floorRadius: 20, grid: [SIZE, SIZE],
});

// ---------------------------------------------------------------------------------------------
// World

const BOX = new THREE.BoxGeometry(1, 1, 1);
const EDGES = new THREE.EdgesGeometry(BOX);
const EDGE_MAT = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 });
const MATS = COLORS.map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
const blocks = new Map();    // "x,y,z" → mesh; cell (x, y, z) spans [x, x+1] × [y, y+1] × [z, z+1]
const key = (x, y, z) => `${x},${y},${z}`;
const inWorld = (x, y, z) => x >= -SIZE / 2 && x < SIZE / 2 && z >= -SIZE / 2 && z < SIZE / 2 && y >= 0 && y < HEIGHT;

function addBlock(x, y, z, colour) {
  if (!inWorld(x, y, z) || blocks.has(key(x, y, z))) return false;
  const m = new THREE.Mesh(BOX, MATS[colour]);
  m.position.set(x + 0.5, y + 0.5, z + 0.5);
  m.castShadow = m.receiveShadow = true;
  m.add(new THREE.LineSegments(EDGES, EDGE_MAT));
  m.userData = { cell: [x, y, z], colour };
  scene.add(m);
  blocks.set(key(x, y, z), m);
  return true;
}

function removeBlock(x, y, z) {
  const m = blocks.get(key(x, y, z));
  if (!m) return false;
  scene.remove(m);
  blocks.delete(key(x, y, z));
  return true;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...blocks.values()].map(m => [...m.userData.cell, m.userData.colour])));
  } catch {}
}

function reset() {
  [...blocks.values()].forEach(m => removeBlock(...m.userData.cell));
  for (let x = -SIZE / 2; x < SIZE / 2; x++) for (let z = -SIZE / 2; z < SIZE / 2; z++) addBlock(x, 0, z, 0);
}

try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  if (!Array.isArray(saved)) throw new Error("nothing saved");
  saved.forEach(([x, y, z, c]) => addBlock(x, y, z, c));
} catch { reset(); }
document.getElementById("voxel-reset").addEventListener("click", () => { reset(); save(); });

// ---------------------------------------------------------------------------------------------
// Aiming: what the cursor points at, and markers for it

const raycaster = new THREE.Raycaster();
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/** The block under view position (x, y) in [0, 1], and the empty cell a block would go in. */
function pick(x, y) {
  raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
  const hit = raycaster.intersectObjects([...blocks.values()], false)[0];
  if (hit) {
    const cell = hit.object.userData.cell, n = hit.face.normal;
    const place = [cell[0] + Math.round(n.x), cell[1] + Math.round(n.y), cell[2] + Math.round(n.z)];
    return { block: cell, place: inWorld(...place) ? place : null };
  }
  const p = raycaster.ray.intersectPlane(floorPlane, new THREE.Vector3());
  const place = p && [Math.floor(p.x), 0, Math.floor(p.z)];
  return place && inWorld(...place) ? { block: null, place } : null;
}

const ghostMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
const ghost = new THREE.Mesh(BOX, ghostMat);
ghost.add(new THREE.LineSegments(EDGES, new THREE.LineBasicMaterial({ color: 0xffffff })));
const outlineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
const outline = new THREE.LineSegments(EDGES, outlineMat);
outline.scale.setScalar(1.04);
scene.add(ghost, outline);

let colour = 1;
function setColour(c) {
  colour = c;
  ghostMat.color.setHex(COLORS[c]);
  swatch.style.background = `#${COLORS[c].toString(16).padStart(6, "0")}`;
}
setColour(colour);
swatch.addEventListener("click", () => setColour((colour + 1) % COLORS.length));

const cursorEl = Object.assign(document.createElement("div"), { className: "voxel-cursor" });
cursorEl.hidden = true;
container.appendChild(cursorEl);

// ---------------------------------------------------------------------------------------------
// Hand input

const cursor = { x: 0.5, y: 0.5 };   // smoothed, in view coordinates [0, 1]
let cursorTarget = null, history = [], frozen = null, lastHandAt = -Infinity;
let pose = "open", poseFrames = 0, armed = true;

const toVec = ([x, y, z]) => new THREE.Vector3(x, y, z);

/** "fist", "pinch", "victory" or "open", from the hand's world landmarks (and its gesture label). */
function classify(hand, current) {
  const w = hand.world.map(toVec), d = (a, b) => w[a].distanceTo(w[b]);
  // A finger is curled when its tip is nearer the wrist than its middle joint is.
  const curled = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, pip]) => d(tip, 0) < d(pip, 0));
  if (hand.gesture === "Closed_Fist" || curled.every(Boolean)) return "fist";
  if (d(4, 8) / Math.max(d(0, 9), 1e-6) < (current === "pinch" ? PINCH_OFF : PINCH_ON)) return "pinch";
  if (hand.gesture === "Victory" || (!curled[0] && !curled[1] && curled[2] && curled[3])) return "victory";
  return "open";
}

function handCursor(hand) {
  let [x, y] = hand.landmarks[8];
  if (mirrorToggle.checked) x = 1 - x;
  const clamp = v => Math.min(Math.max(0.5 + (v - 0.5) * CURSOR_GAIN, 0), 1);
  return { x: clamp(x), y: clamp(y) };
}

/** The smoothed cursor as it was `ms` ago. */
function cursorAgo(ms) {
  const t = performance.now() - ms;
  return { ...(history.findLast(h => h.t <= t) ?? history[0] ?? cursor) };
}

function act(kind, target) {
  let changed = false;
  if (kind === "pinch" && target?.place) changed = addBlock(...target.place, colour);
  else if (kind === "fist" && target?.block) changed = removeBlock(...target.block);
  else if (kind === "victory") setColour((colour + 1) % COLORS.length);
  if (changed) save();
  cursorEl.classList.remove("fired");
  void cursorEl.offsetWidth;   // restart the animation
  cursorEl.classList.add("fired");
}

window.addEventListener("vision-results", e => {
  const hands = (e.detail.gestures || []).filter(h => h.world);
  if (!hands.length) return;
  // Follow the hand nearest the cursor, so a second hand does not steal it.
  const ref = cursorTarget ?? cursor;
  const hand = hands.reduce((best, h) => {
    const c = handCursor(h), dist = Math.hypot(c.x - ref.x, c.y - ref.y);
    return dist < best.dist ? { h, c, dist } : best;
  }, { dist: Infinity });
  cursorTarget = hand.c;
  lastHandAt = performance.now();

  const next = classify(hand.h, pose);
  if (next === pose) poseFrames++;
  else {
    if (pose === "open") frozen = cursorAgo(LOOKBACK_MS);
    if (next === "open") frozen = null;
    pose = next;
    poseFrames = 1;
  }
  if (pose === "open") armed = true;
  else if (armed && poseFrames >= HOLD_FRAMES) {
    armed = false;
    act(pose, pick(frozen.x, frozen.y));
  }
});

// ---------------------------------------------------------------------------------------------
// Mouse input: click to place, right-click to break; dragging still orbits.

let mouse = null, down = null;
const mousePos = e => {
  const r = renderer.domElement.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
};
renderer.domElement.addEventListener("pointermove", e => { mouse = mousePos(e); });
renderer.domElement.addEventListener("pointerleave", () => { mouse = null; });
renderer.domElement.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener("pointerup", e => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const { x, y } = mousePos(e), target = pick(x, y);
  if (e.button === 0) act("pinch", target);
  else if (e.button === 2) act("fist", target);
});
renderer.domElement.addEventListener("contextmenu", e => e.preventDefault());

// ---------------------------------------------------------------------------------------------
// Render loop

let last = performance.now(), reported = "";

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const handVisible = now - lastHandAt < LOST_MS;
  if (!handVisible) { frozen = null; pose = "open"; armed = true; }

  if (handVisible && cursorTarget) {
    const a = 1 - Math.exp(-CURSOR_SMOOTHING * dt);
    cursor.x += (cursorTarget.x - cursor.x) * a;
    cursor.y += (cursorTarget.y - cursor.y) * a;
    history.push({ t: now, x: cursor.x, y: cursor.y });
    while (history.length && history[0].t < now - 1000) history.shift();
  }
  const aim = handVisible ? (frozen ?? cursor) : mouse;
  const target = aim && pick(aim.x, aim.y);

  ghost.visible = !!target?.place && pose !== "fist";
  if (ghost.visible) ghost.position.set(...target.place.map(v => v + 0.5));
  outline.visible = !!target?.block;
  if (outline.visible) outline.position.set(...target.block.map(v => v + 0.5));
  outlineMat.color.setHex(pose === "fist" ? 0xef5350 : 0xffffff);

  cursorEl.hidden = !handVisible;
  if (handVisible) {
    cursorEl.style.left = `${aim.x * 100}%`;
    cursorEl.style.top = `${aim.y * 100}%`;
    cursorEl.dataset.pose = pose;
  }

  status.textContent = handVisible
    ? "Point to aim · pinch to place · fist to break · ✌️ colour"
    : "Show a hand (needs Gestures or Sign on), or click / right-click";
  const state = { blocks: blocks.size, pose: handVisible ? pose : null };
  if (JSON.stringify(state) !== reported) {
    reported = JSON.stringify(state);
    window.dispatchEvent(new CustomEvent("voxel-state", { detail: state }));
  }

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
