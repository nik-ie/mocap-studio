// 3D view: one articulated humanoid per tracked person, with hand models, driven by MediaPipe
// world landmarks (metres). Detections arrive at a few Hz; the render loop eases towards them at
// 60 fps. Motion can be recorded, replayed, downloaded and loaded again.
import * as THREE from "three";
import { createView } from "./view.js";
import * as grab from "./grab.js";

const PALETTE = [0x4fc3f7, 0xffb74d, 0x81c784, 0xce93d8, 0xf06292, 0xfff176];
const SPREAD = 4;          // metres across the scene for the full image width
const SMOOTHING = 12;      // easing rate per second; higher is snappier
const FORGET_MS = 700;     // drop a person or hand not seen for this long
const MATCH_DIST = 0.15;   // max image-space jump (normalised) to keep the same identity
const WRIST_DIST = 0.12;   // max image-space distance to attach a hand to a body's wrist
const FREE_HAND_SCALE = 3; // hands without a body are shown larger
const BODY_HAND_SCALE = 1.6; // true-size hands are hard to see on the chunky mannequin
const VIEW_DIR = new THREE.Vector3(0, 0.22, 1).normalize(); // auto-framing looks from here
// Thumb tip to index tip, as a fraction of palm length (wrist to middle knuckle), so it holds at
// any distance from the camera. Separate on/off thresholds stop a borderline pinch flickering.
const PINCH_ON = 0.3, PINCH_OFF = 0.45;

// MediaPipe: x right, y down, z away from the camera. three.js: y up, +z towards the viewer.
const toVec = ([x, y, z]) => new THREE.Vector3(x, -y, -z);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// Pose landmark indices.
const L = { nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
  lPinky: 17, rPinky: 18, lIndex: 19, rIndex: 20, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26,
  lAnk: 27, rAnk: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32 };
const LIMBS = [
  [L.lSh, L.lEl, 0.045], [L.rSh, L.rEl, 0.045], [L.lEl, L.lWr, 0.038], [L.rEl, L.rWr, 0.038],
  [L.lHip, L.lKnee, 0.07], [L.rHip, L.rKnee, 0.07], [L.lKnee, L.lAnk, 0.055], [L.rKnee, L.rAnk, 0.055],
  [L.lHeel, L.lToe, 0.035], [L.rHeel, L.rToe, 0.035], [L.lAnk, L.lHeel, 0.035], [L.rAnk, L.rHeel, 0.035],
];
const JOINTS = [L.lSh, L.rSh, L.lEl, L.rEl, L.lHip, L.rHip, L.lKnee, L.rKnee, L.lAnk, L.rAnk];
const FEET = [L.lAnk, L.rAnk, L.lHeel, L.rHeel, L.lToe, L.rToe];
const HAND_BONES = [[0,1],[1,2],[2,3],[3,4],[5,6],[6,7],[7,8],[9,10],[10,11],[11,12],
  [13,14],[14,15],[15,16],[17,18],[18,19],[19,20]];
const PALM = [0, 1, 5, 9, 13, 17];

// ---------------------------------------------------------------------------------------------
// Scene

const container = document.getElementById("scene3d");
const status = document.getElementById("scene3d-status");
const mirrorToggle = document.getElementById("avatar-mirror");
const { renderer, scene, camera, controls } = createView(container, {
  camera: [0, 1.4, 4.2], target: [0, 0.9, 0], sun: [2, 5, 4],
  shadow: { left: -4, right: 4, top: 4, bottom: -1 },
});

// ---------------------------------------------------------------------------------------------
// Building blocks

const CYLINDER = new THREE.CylinderGeometry(1, 1, 1, 16);
const SPHERE = new THREE.SphereGeometry(1, 20, 14);

function material(color) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, transparent: true });
}

function mesh(geometry, mat) {
  const m = new THREE.Mesh(geometry, mat);
  m.castShadow = true;
  return m;
}

/** A cylinder between two points; joints are covered by spheres. */
class Segment {
  constructor(parent, mat) {
    this.mesh = mesh(CYLINDER, mat);
    parent.add(this.mesh);
  }
  set(a, b, radius) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    this.mesh.position.copy(a).addScaledVector(dir, 0.5);
    if (len > 1e-6) this.mesh.quaternion.setFromUnitVectors(Y_AXIS, dir.divideScalar(len));
    this.mesh.scale.set(radius, len, radius);
  }
}

class Ball {
  constructor(parent, mat) {
    this.mesh = mesh(SPHERE, mat);
    parent.add(this.mesh);
  }
  set(p, radius) {
    this.mesh.position.copy(p);
    this.mesh.scale.setScalar(radius);
  }
}

/** Torso surface lofted through elliptical rings at the hips, waist, chest and shoulders. */
class Torso {
  static SIDES = 20;
  // [height along hip→shoulder, half-width as a fraction of hip→shoulder width, depth in metres]
  static RINGS = [[-0.06, 0.0, 0.07], [0.0, 0.0, 0.11], [0.45, 0.0, 0.1], [0.8, 1.0, 0.12], [1.0, 1.0, 0.09]];

  constructor(parent, mat) {
    const n = Torso.SIDES, rings = Torso.RINGS.length;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array((rings * n + 2) * 3);
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    const index = [];
    for (let r = 0; r < rings - 1; r++) for (let i = 0; i < n; i++) {
      const a = r * n + i, b = r * n + (i + 1) % n, c = a + n, d = b + n;
      index.push(a, c, b, b, c, d);
    }
    const bottom = rings * n, top = bottom + 1;
    for (let i = 0; i < n; i++) {
      index.push(bottom, i, (i + 1) % n);
      index.push(top, (rings - 1) * n + (i + 1) % n, (rings - 1) * n + i);
    }
    this.geometry.setIndex(index);
    this.mesh = mesh(this.geometry, mat);
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  set(p) {
    const hip = new THREE.Vector3().addVectors(p[L.lHip], p[L.rHip]).multiplyScalar(0.5);
    const sh = new THREE.Vector3().addVectors(p[L.lSh], p[L.rSh]).multiplyScalar(0.5);
    const up = new THREE.Vector3().subVectors(sh, hip);
    const height = up.length();
    up.normalize();
    const hipHalf = p[L.lHip].distanceTo(p[L.rHip]) / 2 + 0.05;
    const shHalf = p[L.lSh].distanceTo(p[L.rSh]) / 2;
    const n = Torso.SIDES, pos = this.positions;
    let k = 0;
    Torso.RINGS.forEach(([t, f, depth]) => {
      // The left/right axis turns from the hip line to the shoulder line going up the body.
      const across = new THREE.Vector3().subVectors(p[L.lHip], p[L.rHip])
        .lerp(new THREE.Vector3().subVectors(p[L.lSh], p[L.rSh]), Math.min(Math.max(t, 0), 1));
      across.addScaledVector(up, -across.dot(up)).normalize();
      const fwd = new THREE.Vector3().crossVectors(across, up);
      const half = t <= 0 ? hipHalf : THREE.MathUtils.lerp(hipHalf * 0.85, shHalf, f || t * t);
      const centre = hip.clone().addScaledVector(up, t * height);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const v = centre.clone().addScaledVector(across, Math.cos(a) * half).addScaledVector(fwd, Math.sin(a) * depth);
        pos[k++] = v.x; pos[k++] = v.y; pos[k++] = v.z;
      }
    });
    const bottom = hip.clone().addScaledVector(up, -0.08), top = sh.clone().addScaledVector(up, 0.02);
    pos.set([bottom.x, bottom.y, bottom.z, top.x, top.y, top.z], k);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}

/** A head with eyes, oriented from the ears and nose so you can see where the person faces. */
class Head {
  constructor(parent, mat) {
    this.group = new THREE.Group();
    this.skull = mesh(SPHERE, mat);
    this.skull.scale.set(1, 1.15, 1.05);
    this.group.add(this.skull);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    this.eyes = [-1, 1].map(side => {
      const eye = new THREE.Mesh(SPHERE, eyeMat);
      eye.scale.setScalar(0.14);
      eye.position.set(side * 0.38, 0.12, 0.92);
      this.group.add(eye);
      return eye;
    });
    parent.add(this.group);
  }
  set(p) {
    const ears = new THREE.Vector3().addVectors(p[L.lEar], p[L.rEar]).multiplyScalar(0.5);
    const right = new THREE.Vector3().subVectors(p[L.lEar], p[L.rEar]);
    const radius = Math.max(0.085, right.length() * 0.6);
    right.normalize();
    const fwd = new THREE.Vector3().subVectors(p[L.nose], ears);
    const up = new THREE.Vector3().crossVectors(fwd, right).normalize();
    fwd.crossVectors(right, up);
    this.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, fwd));
    this.group.position.copy(ears).addScaledVector(up, radius * 0.25);
    this.group.scale.setScalar(radius);
    return { centre: this.group.position, up, radius };
  }
}

const PINCH_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.8 });

/**
 * 21-joint hand: finger bones, knuckles and a palm surface. Also tracks whether thumb and index
 * are pinched together, the point between them (`grip`) and the palm's orientation, which drive
 * the grab view.
 */
class Hand {
  constructor(parent, color) {
    this.pinched = false;
    this.grip = new THREE.Vector3();
    this.orientation = new THREE.Quaternion();
    this.group = new THREE.Group();
    this.mat = material(color);
    this.bones = HAND_BONES.map(() => new Segment(this.group, this.mat));
    this.knuckles = Array.from({ length: 21 }, () => new Ball(this.group, this.mat));
    this.palmGeometry = new THREE.BufferGeometry();
    this.palmGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(18), 3));
    this.palmGeometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
    const palmMat = this.mat.clone();
    palmMat.side = THREE.DoubleSide;
    this.palm = mesh(this.palmGeometry, palmMat);
    this.palm.frustumCulled = false;
    this.group.add(this.palm);
    this.pinchBall = new Ball(this.group, PINCH_MAT);
    parent.add(this.group);
  }
  set(p, scale = 1) {
    const ratio = p[4].distanceTo(p[8]) / Math.max(p[0].distanceTo(p[9]), 1e-6);
    this.pinched = ratio < (this.pinched ? PINCH_OFF : PINCH_ON);
    this.grip.addVectors(p[4], p[8]).multiplyScalar(0.5);
    this.pinchBall.set(this.grip, 0.014 * scale);
    this.pinchBall.mesh.visible = this.pinched;
    // Palm frame: y from the wrist up the middle finger, x across the knuckles.
    const y = new THREE.Vector3().subVectors(p[9], p[0]).normalize();
    const x = new THREE.Vector3().subVectors(p[5], p[17]);
    x.addScaledVector(y, -x.dot(y)).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    this.orientation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));

    HAND_BONES.forEach(([a, b], i) => this.bones[i].set(p[a], p[b], (a < 5 ? 0.011 : 0.009) * scale));
    p.forEach((q, i) => this.knuckles[i].set(q, (i === 0 ? 0.016 : 0.011) * scale));
    const pos = this.palmGeometry.attributes.position;
    PALM.forEach((j, i) => pos.setXYZ(i, p[j].x, p[j].y, p[j].z));
    pos.needsUpdate = true;
    this.palmGeometry.computeVertexNormals();
  }
  set visible(v) { this.group.visible = v; }
  dispose(parent) { parent.remove(this.group); }
}

// ---------------------------------------------------------------------------------------------
// Tracked people and free hands, eased towards the latest detection

const lerpPoints = (cur, target, a) => cur.forEach((c, i) => c.lerp(target[i], a));
const clonePoints = pts => pts.map(p => p.clone());

class Person {
  constructor(color, target) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.color = color;
    this.limbMats = LIMBS.map(() => material(color));
    this.limbs = LIMBS.map((_, i) => new Segment(this.group, this.limbMats[i]));
    this.joints = JOINTS.map(j => new Ball(this.group, this.limbMats[LIMBS.findIndex(l => l[0] === j || l[1] === j)]));
    const body = material(color);
    this.torso = new Torso(this.group, body);
    this.head = new Head(this.group, body);
    this.neck = new Segment(this.group, body);
    this.mittens = [L.lWr, L.rWr].map(() => new Ball(this.group, body));
    this.hands = { [L.lWr]: null, [L.rWr]: null };   // Hand meshes, keyed by wrist index
    this.handTargets = { [L.lWr]: null, [L.rWr]: null };
    this.handCurrent = { [L.lWr]: null, [L.rWr]: null };
    this.handSeen = { [L.lWr]: 0, [L.rWr]: 0 };
    this.target = target;
    this.current = clonePoints(target.points);
  }

  update(dt, now) {
    const a = 1 - Math.exp(-SMOOTHING * dt);
    lerpPoints(this.current, this.target.points, a);
    const p = this.current, vis = this.target.visibility;

    LIMBS.forEach(([i, j, r], k) => {
      this.limbs[k].set(p[i], p[j], r);
      this.limbMats[k].opacity = Math.min(vis[i], vis[j]) < 0.5 ? 0.25 : 1;
    });
    JOINTS.forEach((j, k) => this.joints[k].set(p[j], LIMBS.find(l => l[0] === j || l[1] === j)[2] * 1.2));
    this.torso.set(p);
    const head = this.head.set(p);
    const sh = new THREE.Vector3().addVectors(p[L.lSh], p[L.rSh]).multiplyScalar(0.5);
    this.neck.set(sh, head.centre.clone().addScaledVector(head.up, -head.radius * 0.6), 0.045);

    [L.lWr, L.rWr].forEach((w, k) => {
      const tracked = this.handTargets[w] && now - this.handSeen[w] < FORGET_MS;
      if (tracked) {
        if (!this.hands[w]) this.hands[w] = new Hand(this.group, this.color);
        // The hand's own world landmarks, placed with its wrist on the body's wrist.
        const root = this.handTargets[w][0];
        const target = this.handTargets[w].map(q => q.clone().sub(root).multiplyScalar(BODY_HAND_SCALE).add(p[w]));
        if (!this.handCurrent[w]) this.handCurrent[w] = clonePoints(target);
        lerpPoints(this.handCurrent[w], target, a);
        this.hands[w].set(this.handCurrent[w], BODY_HAND_SCALE);
      } else if (this.hands[w]) {
        this.hands[w].dispose(this.group);
        this.hands[w] = this.handCurrent[w] = null;
      }
      // Without a tracked hand, a mitten between the wrist and the knuckles.
      this.mittens[k].mesh.visible = !tracked;
      const knuckles = new THREE.Vector3().addVectors(p[w + 2], p[w + 4]).multiplyScalar(0.5);
      this.mittens[k].set(p[w].clone().lerp(knuckles, 0.5), 0.045);
    });
  }

  dispose() { scene.remove(this.group); }
}

class FreeHand {
  constructor(color, target) {
    this.hand = new Hand(scene, color);
    this.target = target;
    this.current = clonePoints(target.points);
  }
  update(dt) {
    lerpPoints(this.current, this.target.points, 1 - Math.exp(-SMOOTHING * dt));
    this.hand.set(this.current, FREE_HAND_SCALE);
  }
  dispose() { this.hand.dispose(scene); }
}

let people = [], freeHands = [];

/** First palette colour no visible person is using, so everyone on screen is distinct. */
function freeColor() {
  const used = new Set(people.map(p => p.color));
  return PALETTE.find(c => !used.has(c)) ?? PALETTE[people.length % PALETTE.length];
}

/** Greedy nearest-neighbour matching on an image-space key, so identities persist. */
function match(tracked, detections, key) {
  const pairs = [];
  tracked.forEach((t, i) => detections.forEach((d, j) => {
    const dist = Math.hypot(t.key[0] - key(d)[0], t.key[1] - key(d)[1]);
    if (dist < MATCH_DIST) pairs.push([dist, i, j]);
  }));
  pairs.sort((a, b) => a[0] - b[0]);
  const usedT = new Set(), usedD = new Set(), result = new Map();
  for (const [, i, j] of pairs) {
    if (usedT.has(i) || usedD.has(j)) continue;
    usedT.add(i); usedD.add(j); result.set(j, tracked[i]);
  }
  return result;
}

function ingest(frame, now) {
  const poses = frame.poses || [], hands = (frame.gestures || []).filter(h => h.world);

  // People: world landmarks around the hips, placed across the floor by where they are in the image.
  const detections = poses.map(pose => {
    const hipX = (pose.image[L.lHip][0] + pose.image[L.rHip][0]) / 2;
    const hipY = (pose.image[L.lHip][1] + pose.image[L.rHip][1]) / 2;
    const pts = pose.world.map(toVec);
    const floor = Math.min(...FEET.map(i => pts[i].y));
    const offset = new THREE.Vector3((hipX - 0.5) * SPREAD, -floor, 0);
    return { key: [hipX, hipY], points: pts.map(q => q.add(offset)),
             visibility: pose.image.map(q => q[2]), image: pose.image };
  });
  const matched = match(people, detections, d => d.key);
  detections.forEach((d, j) => {
    let person = matched.get(j);
    if (!person) {
      person = new Person(freeColor(), d);
      people.push(person);
    }
    person.target = d;
    person.key = d.key;
    person.seen = now;
  });

  // Hands: attach to the nearest wrist of a person seen in this frame, otherwise float freely.
  const free = [];
  for (const hand of hands) {
    const [hx, hy] = hand.landmarks[0];
    let best = null, bestDist = WRIST_DIST;
    for (const person of people) {
      if (person.seen !== now) continue;
      for (const w of [L.lWr, L.rWr]) {
        const [wx, wy] = person.target.image[w];
        const dist = Math.hypot(wx - hx, wy - hy);
        if (dist < bestDist) { best = [person, w]; bestDist = dist; }
      }
    }
    if (best) {
      const [person, w] = best;
      person.handTargets[w] = hand.world.map(toVec);
      person.handSeen[w] = now;
    } else {
      const anchor = new THREE.Vector3((hx - 0.5) * SPREAD, 1.6 - hy * 1.2, 0.6);
      free.push({ key: [hx, hy], points: hand.world.map(q => toVec(q).multiplyScalar(FREE_HAND_SCALE).add(anchor)) });
    }
  }
  const matchedHands = match(freeHands, free, d => d.key);
  free.forEach((d, j) => {
    let fh = matchedHands.get(j);
    if (!fh) { fh = new FreeHand(0xe0e0e0, d); freeHands.push(fh); }
    fh.target = d; fh.key = d.key; fh.seen = now;
  });
}

function forget(now) {
  people = people.filter(p => (now - p.seen < FORGET_MS) || (p.dispose(), false));
  freeHands = freeHands.filter(h => (now - h.seen < FORGET_MS) || (h.dispose(), false));
}

// ---------------------------------------------------------------------------------------------
// Recording and playback

const recordBtn = document.getElementById("record");
const playBtn = document.getElementById("play");
const downloadBtn = document.getElementById("download");
const loadInput = document.getElementById("load");
let recording = null, recordStart = 0, lastRecorded = "";
let playback = null, playStart = 0;

function slim(results) {
  return {
    poses: results.poses.map(p => ({ image: p.image, world: p.world })),
    gestures: results.gestures.filter(h => h.world).map(h => ({ landmarks: h.landmarks, world: h.world })),
  };
}

function setButtons() {
  recordBtn.textContent = recording ? "■ Stop" : "● Record";
  recordBtn.classList.toggle("active", !!recording);
  playBtn.textContent = playback ? "■ Stop" : "▶ Play";
  playBtn.disabled = !lastTake && !playback;
  downloadBtn.disabled = !lastTake;
}

let lastTake = null;
recordBtn.addEventListener("click", () => {
  if (recording) {
    lastTake = { version: 1, frames: recording };
    recording = null;
  } else {
    playback = null;
    recording = [];
    recordStart = performance.now();
  }
  setButtons();
});
playBtn.addEventListener("click", () => {
  playback = playback ? null : lastTake;
  playStart = performance.now();
  setButtons();
});
downloadBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(lastTake)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob), download: `motion-${new Date().toISOString().slice(0, 19)}.json`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
});
loadInput.addEventListener("change", async () => {
  const file = loadInput.files[0];
  if (!file) return;
  try {
    const take = JSON.parse(await file.text());
    if (!Array.isArray(take.frames)) throw new Error("no frames");
    lastTake = take;
    playback = take;
    playStart = performance.now();
  } catch (err) {
    status.textContent = `Could not load ${file.name}: ${err.message}`;
  }
  loadInput.value = "";
  setButtons();
});
setButtons();

window.addEventListener("vision-results", e => {
  const now = performance.now();
  const frame = slim(e.detail);
  if (recording) {
    const key = JSON.stringify(frame);
    if (key !== lastRecorded) {
      recording.push({ t: now - recordStart, ...frame });
      lastRecorded = key;
    }
  }
  if (!playback) ingest(frame, now);
});

// ---------------------------------------------------------------------------------------------
// Auto-framing: keep everyone in view until the user orbits; double-click to resume.

let autoFrame = true;
controls.addEventListener("start", () => { autoFrame = false; });
renderer.domElement.addEventListener("dblclick", () => { autoFrame = true; });
const bounds = new THREE.Box3();

function frameScene(dt) {
  bounds.makeEmpty();
  people.forEach(p => p.current.forEach(q => bounds.expandByPoint(q)));
  freeHands.forEach(h => h.current.forEach(q => bounds.expandByPoint(q)));
  if (bounds.isEmpty()) return;
  const centre = bounds.getCenter(new THREE.Vector3()).applyMatrix4(scene.matrix), size = bounds.getSize(new THREE.Vector3());
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const dist = Math.max(Math.max(size.y, 1.2) * 0.65 / tan,
                        Math.max(size.x, 0.8) * 0.6 / (tan * camera.aspect), 1.5) + size.z / 2;
  const a = 1 - Math.exp(-2.5 * dt);
  controls.target.lerp(centre, a);
  camera.position.lerp(controls.target.clone().addScaledVector(VIEW_DIR, dist), a);
}

// ---------------------------------------------------------------------------------------------
// Render loop

const poseToggle = document.querySelector('input[data-mode="poses"]');
const handToggle = document.querySelector('input[data-mode="gestures"]');
let last = performance.now(), playIndex = 0;

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  if (playback && playback.frames.length) {
    const frames = playback.frames, duration = frames[frames.length - 1].t + 100;
    const t = (now - playStart) % duration;
    if (t < (frames[playIndex]?.t ?? 0)) playIndex = 0;
    while (playIndex < frames.length - 1 && frames[playIndex + 1].t <= t) playIndex++;
    ingest(frames[playIndex], now);
  }
  forget(now);
  people.forEach(p => p.update(dt, now));
  freeHands.forEach(h => h.update(dt));
  // Mirrored by flipping the whole scene; three.js flips face winding to match.
  scene.scale.x = mirrorToggle.checked ? -1 : 1;
  scene.updateMatrix();
  if (autoFrame) frameScene(dt);
  grab.update([...people.flatMap(p => [p.hands[L.lWr], p.hands[L.rWr]].filter(Boolean)),
               ...freeHands.map(h => h.hand)], dt);

  if (recording) status.textContent = `Recording… ${((now - recordStart) / 1000).toFixed(1)} s, ${recording.length} frames`;
  else if (playback) status.textContent = `Playing back ${playback.frames.length} frames`;
  else if (!poseToggle.checked && !handToggle.checked) status.textContent = "Turn on Pose (and Gestures for hands) to drive the models";
  else status.textContent = `${people.length} ${people.length === 1 ? "person" : "people"}`
    + (freeHands.length ? `, ${freeHands.length} free hand${freeHands.length > 1 ? "s" : ""}` : "")
    + (autoFrame ? " · drag to orbit" : " · double-click to re-frame");

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
