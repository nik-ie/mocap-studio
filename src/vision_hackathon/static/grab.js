// Grab view: a box of physics objects you pick up and throw by hand. The point between thumb and
// index steers a cursor over the view, as in the build view; pinching picks the object nearest the
// cursor (within PICK_RADIUS) and it follows the cursor in a plane facing the camera, twisting with
// the hand if enabled. Open the pinch to let go: the object keeps the velocity it was moving at,
// so letting go mid-swing flings it. With a mouse, drag an object to throw it; drag elsewhere orbits.
// Hands come from avatar.js (`ingest`), so recorded motion plays back here too.
import * as THREE from "three";
import * as CANNON from "/static/vendor/cannon-es.js";
import { createView } from "./view.js";

const ARENA = 2.5;           // walls at ±ARENA metres in x and z
const CEILING = 3.5;         // held objects stay below this
const CURSOR_GAIN = 1.6;     // the middle 1/1.6 of the camera image spans the whole view
const CURSOR_SMOOTHING = 18; // easing rate per second
const LOOKBACK_MS = 150;     // a pinch picks what the cursor was over this long before it closed
const LOST_MS = 600;         // drop the object and hide the cursor after this long without a hand
const PICK_RADIUS = 0.08;    // view heights between cursor and an object's edge to still pick it
const FOLLOW = 14;           // rate per second a held object closes the gap to the cursor
const FLING_GAIN = 1.3;      // release velocity multiplier, so throws carry
const MAX_SPEED = 14;        // m/s cap on a held object's speed
// Thumb tip to index tip over palm length, as in avatar.js.
const PINCH_ON = 0.3, PINCH_OFF = 0.45;
const FACE_COLORS = [0xef5350, 0x26a69a, 0x66bb6a, 0xffca28, 0x42a5f5, 0xab47bc];

const container = document.getElementById("grab3d");
const status = document.getElementById("grab3d-status");
const rotateToggle = document.getElementById("grab-rotate");
const mirrorToggle = document.getElementById("grab-mirror");
const { renderer, scene, camera, controls } = createView(container, {
  camera: [0, 3, 6.3], target: [0, 0.7, 0], sun: [2, 6, 3],
  shadow: { left: -4, right: 4, top: 4, bottom: -4 },
});

// ---------------------------------------------------------------------------------------------
// Physics world: floor, four walls and the objects

const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
world.allowSleep = true;
world.defaultContactMaterial.friction = 0.35;
world.defaultContactMaterial.restitution = 0.35;
const addStatic = (shape, [x, y, z], [ax, ay, az, angle] = [1, 0, 0, 0]) => {
  const body = new CANNON.Body({ mass: 0, shape, position: new CANNON.Vec3(x, y, z) });
  body.quaternion.setFromAxisAngle(new CANNON.Vec3(ax, ay, az), angle);
  world.addBody(body);
};
addStatic(new CANNON.Plane(), [0, 0, 0], [1, 0, 0, -Math.PI / 2]);
const wall = new CANNON.Box(new CANNON.Vec3(ARENA, 4, 0.5));
addStatic(wall, [0, 4, -ARENA - 0.5]);
addStatic(wall, [0, 4, ARENA + 0.5]);
addStatic(wall, [-ARENA - 0.5, 4, 0], [0, 1, 0, Math.PI / 2]);
addStatic(wall, [ARENA + 0.5, 4, 0], [0, 1, 0, Math.PI / 2]);

// The walls are invisible; a line on the floor shows where they are.
const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector3(x * ARENA, 0.005, z * ARENA))),
  new THREE.LineBasicMaterial({ color: 0x666666 }));
scene.add(rim);

const v3 = (x, y, z) => new CANNON.Vec3(x, y, z);
const SPECS = [
  { name: "cube", mass: 1, at: [0, 0.25, 0], colors: FACE_COLORS,
    geometry: new THREE.BoxGeometry(0.5, 0.5, 0.5), shape: new CANNON.Box(v3(0.25, 0.25, 0.25)) },
  { name: "ball", mass: 0.6, at: [-1.3, 0.3, 0.4], color: 0xff7043,
    geometry: new THREE.SphereGeometry(0.3, 32, 16), shape: new CANNON.Sphere(0.3) },
  { name: "marble", mass: 0.3, at: [1.2, 0.18, 0.9], color: 0x42a5f5,
    geometry: new THREE.SphereGeometry(0.18, 24, 12), shape: new CANNON.Sphere(0.18) },
  { name: "crate", mass: 2, at: [1.4, 0.35, -0.8], color: 0xa1887f,
    geometry: new THREE.BoxGeometry(0.7, 0.7, 0.7), shape: new CANNON.Box(v3(0.35, 0.35, 0.35)) },
  { name: "can", mass: 0.5, at: [-0.6, 0.3, -1.1], color: 0xe0e0e0,
    geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.6, 24), shape: new CANNON.Cylinder(0.2, 0.2, 0.6, 16) },
  { name: "plank", mass: 1.2, at: [-1.2, 0.1, 1.5], color: 0xffca28,
    geometry: new THREE.BoxGeometry(1.2, 0.2, 0.35), shape: new CANNON.Box(v3(0.6, 0.1, 0.175)) },
];

const objects = SPECS.map(spec => {
  const mats = (spec.colors ?? [spec.color]).map(color =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0 }));
  const mesh = new THREE.Mesh(spec.geometry, mats.length > 1 ? mats : mats[0]);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(spec.geometry, 30),
    new THREE.LineBasicMaterial({ color: 0x111111 })));
  scene.add(mesh);
  spec.geometry.computeBoundingSphere();
  const body = new CANNON.Body({ mass: spec.mass, shape: spec.shape, angularDamping: 0.2, linearDamping: 0.05 });
  world.addBody(body);
  const obj = { name: spec.name, mesh, mats, body, home: spec.at,
                radius: spec.geometry.boundingSphere.radius };
  mesh.userData.obj = obj;
  return obj;
});

function place(obj) {
  obj.body.type = CANNON.Body.DYNAMIC;
  obj.body.position.set(...obj.home);
  obj.body.quaternion.set(0, 0, 0, 1);
  obj.body.velocity.setZero();
  obj.body.angularVelocity.setZero();
  obj.body.wakeUp();
}
objects.forEach(place);

document.getElementById("grab-reset").addEventListener("click", () => {
  release(false);
  objects.forEach(place);
});

// ---------------------------------------------------------------------------------------------
// Picking and holding

const raycaster = new THREE.Raycaster();
const ndc = ({ x, y }) => new THREE.Vector2(x * 2 - 1, 1 - y * 2);

/** The object under the cursor, else the one whose edge is nearest it within PICK_RADIUS. */
function pick(at) {
  raycaster.setFromCamera(ndc(at), camera);
  const hit = raycaster.intersectObjects(objects.map(o => o.mesh), false)[0];
  if (hit) return hit.object.userData.obj;
  const h = container.clientHeight, w = container.clientWidth, tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  let best = null, bestGap = PICK_RADIUS;
  for (const obj of objects) {
    const p = obj.mesh.position.clone().project(camera);
    if (p.z > 1) continue;  // behind the camera
    const dist = camera.position.distanceTo(obj.mesh.position);
    const r = obj.radius / (dist * tan) / 2;              // projected radius, in view heights
    const dx = ((p.x + 1) / 2 - at.x) * w / h, dy = (1 - p.y) / 2 - at.y;
    const gap = Math.hypot(dx, dy) - r;
    if (gap < bestGap) { best = obj; bestGap = gap; }
  }
  return best;
}

// While held: the plane facing the camera through the grab point, and where on it the cursor
// was relative to the object, so the object does not jump to the cursor.
const held = { obj: null, plane: new THREE.Plane(), offset: new THREE.Vector3(),
               target: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
               startHand: new THREE.Quaternion(), startObj: new THREE.Quaternion(), byMouse: false };

function cursorOnPlane(at) {
  raycaster.setFromCamera(ndc(at), camera);
  return raycaster.ray.intersectPlane(held.plane, new THREE.Vector3());
}

function hold(obj, at, byMouse) {
  release(false);
  held.obj = obj;
  held.byMouse = byMouse;
  held.plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), obj.mesh.position);
  const p = cursorOnPlane(at) ?? obj.mesh.position.clone();
  held.offset.subVectors(obj.mesh.position, p);
  held.target.copy(obj.mesh.position);
  held.quaternion.copy(obj.mesh.quaternion);
  held.startObj.copy(obj.mesh.quaternion);
  held.startHand.copy(hand.orientation);
  // Kinematic: moved by the velocity we set, pushing other objects without being pushed back.
  obj.body.type = CANNON.Body.KINEMATIC;
}

function release(fling = true) {
  const obj = held.obj;
  if (!obj) return;
  held.obj = null;
  const v = obj.body.velocity.clone(), w = obj.body.angularVelocity.clone();
  obj.body.type = CANNON.Body.DYNAMIC;
  obj.body.velocity.copy(fling ? v.scale(FLING_GAIN) : new CANNON.Vec3());
  obj.body.angularVelocity.copy(fling ? w : new CANNON.Vec3());
  obj.body.wakeUp();
}

/** Point a held body at its target by setting velocities, so collisions and throws come out right. */
function steer(dt) {
  const { obj, target, quaternion } = held;
  const r = obj.radius * 0.8;
  target.x = THREE.MathUtils.clamp(target.x, -ARENA + r, ARENA - r);
  target.z = THREE.MathUtils.clamp(target.z, -ARENA + r, ARENA - r);
  target.y = THREE.MathUtils.clamp(target.y, r, CEILING);
  const k = Math.min(FOLLOW, 1 / dt);
  const v = target.clone().sub(obj.body.position).multiplyScalar(k);
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  obj.body.velocity.set(v.x, v.y, v.z);
  obj.body.wakeUp();   // a sleeping body is not moved, even a kinematic one
  // Angular velocity along the shortest turn from the current orientation to the target.
  const q = new THREE.Quaternion().copy(obj.body.quaternion);
  const turn = quaternion.clone().multiply(q.invert());
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  const cos = Math.min(turn.w, 1), angle = 2 * Math.acos(cos), s = Math.sqrt(1 - cos * cos);
  if (s < 1e-4) obj.body.angularVelocity.setZero();
  else obj.body.angularVelocity.set(turn.x / s * angle * k, turn.y / s * angle * k, turn.z / s * angle * k);
}

// ---------------------------------------------------------------------------------------------
// Hand input

const cursorEl = Object.assign(document.createElement("div"), { className: "hand-cursor" });
cursorEl.hidden = true;
container.appendChild(cursorEl);

const cursor = { x: 0.5, y: 0.5 };   // smoothed, in view coordinates [0, 1]
const hand = { target: null, pinched: false, seen: -Infinity, orientation: new THREE.Quaternion() };
let history = [];

// MediaPipe: x right, y down, z away from the camera. three.js: y up, +z towards the viewer.
const toVec = ([x, y, z]) => new THREE.Vector3(x, -y, -z);

function handCursor(h) {
  let x = (h.landmarks[4][0] + h.landmarks[8][0]) / 2, y = (h.landmarks[4][1] + h.landmarks[8][1]) / 2;
  if (mirrorToggle.checked) x = 1 - x;
  const clamp = v => Math.min(Math.max(0.5 + (v - 0.5) * CURSOR_GAIN, 0), 1);
  return { x: clamp(x), y: clamp(y) };
}

function palmOrientation(p) {
  // Palm frame: y from the wrist up the middle finger, x across the knuckles.
  const y = new THREE.Vector3().subVectors(p[9], p[0]).normalize();
  const x = new THREE.Vector3().subVectors(p[5], p[17]);
  x.addScaledVector(y, -x.dot(y)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** The smoothed cursor as it was `ms` ago. */
function cursorAgo(ms) {
  const t = performance.now() - ms;
  return { ...(history.findLast(h => h.t <= t) ?? history[0] ?? cursor) };
}

/** Called by avatar.js with each frame's hands (live or played back). */
export function ingest(hands, now) {
  if (!hands.length) return;
  // Follow the hand nearest the cursor, so a second hand does not steal it.
  const ref = hand.target ?? cursor;
  const best = hands.reduce((best, h) => {
    const c = handCursor(h), dist = Math.hypot(c.x - ref.x, c.y - ref.y);
    return dist < best.dist ? { h, c, dist } : best;
  }, { dist: Infinity });
  hand.target = best.c;
  hand.seen = now;
  const p = best.h.world.map(toVec);
  hand.orientation.copy(palmOrientation(p));
  const ratio = p[4].distanceTo(p[8]) / Math.max(p[0].distanceTo(p[9]), 1e-6);
  const pinched = ratio < (hand.pinched ? PINCH_OFF : PINCH_ON);
  if (pinched && !hand.pinched && !held.byMouse) {
    const at = cursorAgo(LOOKBACK_MS), obj = pick(at);
    if (obj) {
      hold(obj, at, false);
      // Measured from the cursor now, so the object does not lag where the pinch closed.
      held.offset.subVectors(obj.mesh.position, cursorOnPlane(cursor) ?? obj.mesh.position);
    }
  } else if (!pinched && hand.pinched && held.obj && !held.byMouse) release();
  hand.pinched = pinched;
}

// ---------------------------------------------------------------------------------------------
// Mouse input: drag an object to throw it; dragging anywhere else orbits.

let mouse = null;
const mousePos = e => {
  const r = renderer.domElement.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
};
renderer.domElement.addEventListener("pointermove", e => { mouse = mousePos(e); });
renderer.domElement.addEventListener("pointerleave", () => { mouse = null; });
renderer.domElement.addEventListener("pointerdown", e => {
  if (e.button !== 0) return;
  mouse = mousePos(e);
  raycaster.setFromCamera(ndc(mouse), camera);
  const hit = raycaster.intersectObjects(objects.map(o => o.mesh), false)[0];
  if (!hit) return;
  hold(hit.object.userData.obj, mouse, true);
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener("pointerup", () => {
  if (held.byMouse) release();
  held.byMouse = false;
  controls.enabled = true;
});

// ---------------------------------------------------------------------------------------------
// Render loop

let last = performance.now(), reported = "";

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const handVisible = now - hand.seen < LOST_MS;
  if (!handVisible) {
    hand.pinched = false;
    if (held.obj && !held.byMouse) release(false);
  }
  if (handVisible && hand.target) {
    const a = 1 - Math.exp(-CURSOR_SMOOTHING * dt);
    cursor.x += (hand.target.x - cursor.x) * a;
    cursor.y += (hand.target.y - cursor.y) * a;
    history.push({ t: now, x: cursor.x, y: cursor.y });
    while (history.length && history[0].t < now - 1000) history.shift();
  }

  if (held.obj) {
    const at = held.byMouse ? mouse : cursor;
    const p = at && cursorOnPlane(at);
    if (p) held.target.addVectors(p, held.offset);
    if (!held.byMouse && rotateToggle.checked) {
      // The hand's rotation since the pinch began, applied on top of the object's rotation then.
      const turn = hand.orientation.clone().multiply(held.startHand.clone().invert());
      // Reflecting x maps a rotation's quaternion (x, y, z, w) to (x, -y, -z, w).
      if (mirrorToggle.checked) turn.set(turn.x, -turn.y, -turn.z, turn.w);
      held.quaternion.copy(turn).multiply(held.startObj);
    }
    steer(dt);
  }
  if (dt > 0) world.step(1 / 60, dt, 5);
  for (const obj of objects) {
    // Anything that escapes (a throw fast enough to tunnel through a wall) comes back home.
    const { x, y, z } = obj.body.position;
    if (y < -1 || Math.abs(x) > ARENA + 1 || Math.abs(z) > ARENA + 1) place(obj);
    obj.mesh.position.copy(obj.body.position);
    obj.mesh.quaternion.copy(obj.body.quaternion);
  }

  // Glow: bright on the held object, faint on the one a pinch would pick now.
  const hover = !held.obj && handVisible ? pick(cursor) : null;
  for (const obj of objects) {
    const glow = obj === held.obj ? 0.4 : obj === hover ? 0.15 : 0;
    obj.mats.forEach(m => { m.emissiveIntensity = glow; });
  }

  cursorEl.hidden = !handVisible;
  if (handVisible) {
    cursorEl.style.left = `${cursor.x * 100}%`;
    cursorEl.style.top = `${cursor.y * 100}%`;
    cursorEl.dataset.pose = hand.pinched ? "pinch" : "open";
  }
  status.textContent = held.obj ? `Holding the ${held.obj.name}: swing and open to throw`
    : handVisible ? "Point at an object and pinch to grab it"
    : "Show a hand (needs Gestures or Sign on), or drag an object";
  const state = { holding: held.obj?.name ?? null, pinching: handVisible && hand.pinched };
  if (JSON.stringify(state) !== reported) {
    reported = JSON.stringify(state);
    window.dispatchEvent(new CustomEvent("grab-state", { detail: state }));
  }

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
