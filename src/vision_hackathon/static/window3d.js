// Window view: head-coupled perspective, so the screen behaves like a window into a box behind it.
// The viewer's eyes come from the Pose landmarks: their spacing in the image against an average
// 63 mm between pupils gives the distance from the camera, and the camera's field of view turns
// the point between them into a head position in metres. The scene is then drawn with an off-axis
// projection from that point through the canvas's physical rectangle on the screen (the whole
// screen in fullscreen), so the view shifts as you move like it would through real glass.
// Units are metres; the origin is the centre of the screen, x right, y up, z towards the viewer.
// On a MacBook the box is instead the keyboard deck carried on behind the screen: its floor is the
// deck's plane and its side walls stand on the deck's edges, tilted by the lid angle the server
// reads from the hinge sensor, so the real edges of the laptop run on into the room.
import * as THREE from "three";

const IPD = 0.063;           // average adult distance between pupils, metres
const SMOOTHING = 8;         // easing rate per second towards the latest head position
const LOST_MS = 1500;        // forget the viewer after this long without seeing their eyes
const MATCH_DIST = 0.15;     // max image-space jump (normalised) to keep following the same person
const MIN_VISIBILITY = 0.5;  // eye landmarks less visible than this are ignored
const DEPTH = 1.2;           // depth of the box behind the screen, in window widths
const DEFAULT_EYE = new THREE.Vector3(0, 0, 0.6);  // where the viewer is assumed to be when unseen
// MacBook Pro 14" body: the deck is 31.26 cm wide, and the hinge runs about 2.1 cm below the
// bottom of the picture (22.12 cm lid less a 19.64 cm display and a 0.35 cm top bezel).
const DECK_WIDTH = 0.3126, HINGE_BELOW = 0.021, DECK_ROOM_HEIGHT = 0.3;
const DEFAULT_LID = 110;     // degrees, when the server has no lid sensor

// Physical screens: visible width and height in metres, and the camera's height above the top
// edge of the picture (negative is below it, like the MacBook's notch camera).
const SCREENS = {
  mbp14: { width: 0.3024, height: 0.1964, camera: -0.004 },  // 3024 × 1964 at 254 ppi
  lcd27: { width: 0.5977, height: 0.3362, camera: 0.02 },    // 27" diagonal, 16:9
};
// Horizontal field of view across the sensor's long side, degrees.
const CAMERAS = { picam3: 66, picam3wide: 102, picamv2: 62.2, webcam: 65 };

const section = document.getElementById("window");
const container = document.getElementById("window3d");
const status = document.getElementById("window3d-status");
const mirrorToggle = document.getElementById("window-mirror");
const screenSelect = document.getElementById("window-screen");
const cameraSelect = document.getElementById("window-camera");
const rotateSelect = document.getElementById("rotate");
const calibrateDistance = document.getElementById("window-distance");
const cameraSize = [Number(section.dataset.cameraWidth), Number(section.dataset.cameraHeight)];

// Defaults when nothing is remembered: a MacBook's screen has a 1.54 aspect, and then its own
// webcam is the likely camera; otherwise the 27" monitor with the Pi camera.
const isMacBook = Math.abs(screen.width / screen.height - 3024 / 1964) < 0.02;
const remembered = id => { try { return localStorage.getItem(`value:${id}`) !== null; } catch { return false; } };
if (!remembered("window-screen")) screenSelect.value = isMacBook ? "mbp14" : "lcd27";
if (!remembered("window-camera")) cameraSelect.value = isMacBook ? "webcam" : "picam3";

// Calibration: one factor on the estimated position, fixing both a wrong field of view and an
// eye spacing that is not the average.
let calibration = 1;
try { calibration = Number(localStorage.getItem("window:calibration")) || 1; } catch {}
const setCalibration = k => {
  calibration = k;
  try { localStorage.setItem("window:calibration", String(k)); } catch {}
};
cameraSelect.addEventListener("change", () => setCalibration(1));

// ---------------------------------------------------------------------------------------------
// Renderer and the box behind the screen

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera();

// The box is built 1 wide with its floor at y = 0 and `height` high, its open front at z = 0, then
// scaled to metres: to the canvas on a monitor, or to the deck on a MacBook. Nothing is drawn in
// front of the screen except the one object meant to come out of it.
const room = new THREE.Group();
scene.add(room);
scene.add(new THREE.HemisphereLight(0xffffff, 0x202020, 0.6));
renderer.localClippingEnabled = true;
const behindScreen = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)];

let built = null;  // { height, deck } the room was built for

function buildRoom(height, deck) {
  room.traverse(o => { o.geometry?.dispose(); });
  room.clear();
  const top = height, bottom = 0;
  // A deck's room starts at the hinge, but the lid leans back over it, so the objects (and the
  // box with them) move further back to stay behind the screen.
  const back = deck ? 0.35 : 0, depth = DEPTH + back;

  const walls = new THREE.Mesh(new THREE.BoxGeometry(1, height, depth),
    new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.9, side: THREE.BackSide,
                                     clippingPlanes: behindScreen }));
  walls.position.set(0, height / 2, -depth / 2);   // the front face is culled from inside: the screen is the opening
  walls.receiveShadow = true;
  room.add(walls);

  // Grid lines down the walls and rings at each depth step: the strongest cue for depth.
  const pts = [], rings = 8, lanes = 8;
  for (let i = 0; i <= rings; i++) {
    const z = -depth * i / rings;
    pts.push([-0.5, bottom, z], [0.5, bottom, z], [0.5, bottom, z], [0.5, top, z],
             [0.5, top, z], [-0.5, top, z], [-0.5, top, z], [-0.5, bottom, z]);
  }
  for (let i = 0; i <= lanes; i++) {
    const x = -0.5 + i / lanes, y = bottom + height * i / lanes;
    pts.push([x, bottom, 0], [x, bottom, -depth], [x, top, 0], [x, top, -depth],
             [-0.5, y, 0], [-0.5, y, -depth], [0.5, y, 0], [0.5, y, -depth],
             [x, bottom, -depth], [x, top, -depth], [-0.5, y, -depth], [0.5, y, -depth]);
  }
  room.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p))),
    new THREE.LineBasicMaterial({ color: 0x2f6f8f, clippingPlanes: behindScreen })));
  if (deck) {
    // The deck's side edges, carried on into the room, brighter so they read as one line.
    room.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(
      [[-0.5, 0], [-0.5, -depth], [0.5, 0], [0.5, -depth]].map(([x, z]) => new THREE.Vector3(x, 0.001, z))),
      new THREE.LineBasicMaterial({ color: 0xffffff, clippingPlanes: behindScreen })));
  }

  const add = (geometry, color, [x, y, z], rotation = [0, 0, 0], clip = true) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(
      { color, roughness: 0.4, clippingPlanes: clip ? behindScreen : null }));
    mesh.position.set(x, y, z);
    mesh.rotation.set(...rotation);
    mesh.castShadow = mesh.receiveShadow = true;
    room.add(mesh);
    return mesh;
  };
  const hang = (r, color, [x, z], drop) => {
    const y = top - drop;
    add(new THREE.SphereGeometry(r, 32, 16), color, [x, y, z]);
    room.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(
      [new THREE.Vector3(x, top, z), new THREE.Vector3(x, y + r, z)]),
      new THREE.LineBasicMaterial({ color: 0x888888, clippingPlanes: behindScreen })));
  };
  // On the floor, at the back, middle and front of the box.
  add(new THREE.BoxGeometry(0.2, 0.2, 0.2), 0xef5350, [-0.26, bottom + 0.1, -0.85 - back], [0, 0.5, 0]);
  add(new THREE.SphereGeometry(0.1, 32, 16), 0x42a5f5, [0.24, bottom + 0.1, -0.45 - back]);
  add(new THREE.ConeGeometry(0.09, 0.26, 32), 0xffca28, [0.3, bottom + 0.13, -1.0 - back]);
  add(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 24), 0x66bb6a, [-0.08, bottom + 0.15, -0.3 - back]);
  add(new THREE.BoxGeometry(0.14, 0.14, 0.14), 0xab47bc, [-0.34, bottom + 0.07, -0.2 - back], [0, -0.3, 0]);
  // Hanging from the ceiling at different depths.
  hang(0.05, 0xfafafa, [-0.15, -0.2 - back], height * 0.35);
  hang(0.07, 0xff7043, [0.12, -0.6 - back], height * 0.45);
  hang(0.05, 0x26a69a, [0.32, -1.1 - back], height * 0.3);
  hang(0.04, 0xfdd835, [-0.38, -0.95 - back], height * 0.55);
  // Floating in front of the screen, so it seems to come out of it.
  add(new THREE.TorusKnotGeometry(0.045, 0.015, 96, 12), 0x26c6da, [0.05, height / 2 - 0.02, 0.12], [0.4, 0.6, 0], false);

  const lamp = new THREE.SpotLight(0xffffff, 3, 0, Math.PI / 3, 0.5, 0);
  lamp.position.set(0, top - 0.02, -0.1 - back);
  lamp.target.position.set(0, bottom, -depth * 0.6);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.camera.near = 0.005;   // the room can be only centimetres across
  room.add(lamp, lamp.target);
  built = { height, deck };
}

// ---------------------------------------------------------------------------------------------
// Where the canvas is on the physical screen

/** The canvas's rectangle in screen metres: { left, right, top, bottom }. */
function windowRect(screenSpec) {
  const perPx = screenSpec.width / screen.width;
  const r = renderer.domElement.getBoundingClientRect();
  let x = r.left, y = r.top;
  if (!document.fullscreenElement) {
    // Browser chrome is assumed to be all above the page. The screen's origin in the global
    // coordinates screenX/Y use is approximated by its available area (off by the menu bar,
    // except on the main screen, where both are 0 at the top).
    x += window.screenX - (screen.availLeft ?? 0) + (window.outerWidth - window.innerWidth) / 2;
    y += window.screenY - (screen.availTop > 100 ? screen.availTop : 0) + window.outerHeight - window.innerHeight;
  }
  return {
    left: (x - screen.width / 2) * perPx, right: (x + r.width - screen.width / 2) * perPx,
    top: (screen.height / 2 - y) * perPx, bottom: (screen.height / 2 - y - r.height) * perPx,
  };
}

// ---------------------------------------------------------------------------------------------
// The viewer's head, from the eyes in the Pose landmarks

const eye = DEFAULT_EYE.clone();                 // smoothed, screen metres
let eyeTarget = null, raw = null, lastSeen = -Infinity, followKey = null;
let lidTarget = null, lid = DEFAULT_LID;          // degrees between screen and deck; lid is smoothed

window.addEventListener("vision-results", e => {
  const now = performance.now();
  lidTarget = e.detail.lid ?? null;
  const people = (e.detail.poses || []).map(p => {
    const [l, r] = [p.image[2], p.image[5]];   // left and right eye centres
    if (l[2] < MIN_VISIBILITY || r[2] < MIN_VISIBILITY) return null;
    return { l, r, key: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2] };
  }).filter(Boolean);
  if (!people.length) return;
  // Keep following the same person while they are in view; otherwise take the nearest (widest eyes).
  const near = followKey && now - lastSeen < LOST_MS
    && people.find(p => Math.hypot(p.key[0] - followKey[0], p.key[1] - followKey[1]) < MATCH_DIST);
  const person = near || people.reduce((a, b) =>
    Math.hypot(a.l[0] - a.r[0], a.l[1] - a.r[1]) > Math.hypot(b.l[0] - b.r[0], b.l[1] - b.r[1]) ? a : b);
  followKey = person.key;
  lastSeen = now;

  // Pinhole camera: the frame as the server rotated it, focal length in pixels from the
  // horizontal field of view across the sensor's long side.
  const rotated = Number(rotateSelect.value) % 180 !== 0;
  const [w, h] = rotated ? [cameraSize[1], cameraSize[0]] : cameraSize;
  const focal = Math.max(...cameraSize) / 2 / Math.tan(THREE.MathUtils.degToRad(CAMERAS[cameraSelect.value]) / 2);
  const spacing = Math.hypot((person.l[0] - person.r[0]) * w, (person.l[1] - person.r[1]) * h);
  const z = IPD * focal / Math.max(spacing, 1);
  // Camera coordinates: x right and y down in the image, z away from the camera.
  raw = new THREE.Vector3((person.key[0] - 0.5) * w * z / focal, (person.key[1] - 0.5) * h * z / focal, z);
  const spec = SCREENS[screenSelect.value];
  const k = calibration;
  // The camera faces the viewer, so their right is the image's left, unless the feed is mirrored.
  eyeTarget = new THREE.Vector3((mirrorToggle.checked ? 1 : -1) * raw.x * k,
                                spec.height / 2 + spec.camera - raw.y * k, raw.z * k);
});

document.getElementById("window-calibrate").addEventListener("click", () => {
  if (!raw || performance.now() - lastSeen > LOST_MS) {
    status.textContent = "Calibrate needs your eyes in view (turn Pose on)";
    return;
  }
  setCalibration(Number(calibrateDistance.value) / 100 / raw.z);
});

// ---------------------------------------------------------------------------------------------
// Render loop

new ResizeObserver(() => renderer.setSize(container.clientWidth, container.clientHeight)).observe(container);
let last = performance.now(), reported = "";

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const tracking = now - lastSeen < LOST_MS && eyeTarget;
  const spec = SCREENS[screenSelect.value];
  const rect = windowRect(spec);
  const width = rect.right - rect.left, height = rect.top - rect.bottom;

  const deck = screenSelect.value === "mbp14";
  lid += ((lidTarget ?? DEFAULT_LID) - lid) * (1 - Math.exp(-SMOOTHING * dt));

  if (width > 0 && height > 0) {
    if (deck) {
      // Floor on the deck's plane, hinged below the picture: at a lid angle of 90° the deck
      // points straight out of the screen, and it swings down with the screen as the lid opens.
      if (built?.deck !== true) buildRoom(DECK_ROOM_HEIGHT / DECK_WIDTH, true);
      room.scale.setScalar(DECK_WIDTH);
      room.position.set(0, -spec.height / 2 - HINGE_BELOW, 0);
      room.rotation.x = THREE.MathUtils.degToRad(lid - 90);
    } else {
      // Floor along the canvas's bottom edge, and the box as wide and tall as the canvas.
      if (built?.deck !== false || Math.abs(height / width - built.height) > 0.001) buildRoom(height / width, false);
      room.scale.setScalar(width);
      room.position.set((rect.left + rect.right) / 2, rect.bottom, 0);
      room.rotation.x = 0;
    }

    const goal = tracking ? eyeTarget
      : DEFAULT_EYE.clone().add(new THREE.Vector3((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, 0));
    eye.lerp(goal, 1 - Math.exp(-SMOOTHING * dt));
    eye.z = Math.max(eye.z, 0.05);

    // Off-axis frustum: from the eye through the window's edges, cut at the near plane.
    const near = 0.01, far = 20, s = near / eye.z;
    camera.position.copy(eye);
    camera.updateMatrixWorld();
    camera.projectionMatrix.makePerspective((rect.left - eye.x) * s, (rect.right - eye.x) * s,
                                            (rect.top - eye.y) * s, (rect.bottom - eye.y) * s, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    renderer.render(scene, camera);
  }

  const cm = v => `${Math.round(v * 100)}`;
  status.textContent = (tracking
    ? `Head at ${cm(eye.x)}, ${cm(eye.y)} cm, ${cm(eye.z)} cm from the screen`
    : "Show your face (needs Pose on)")
    + (deck ? ` · lid ${Math.round(lid)}°${lidTarget === null ? " (assumed; no sensor)" : ""}` : "");
  const state = { tracking: !!tracking, distance: tracking ? Math.round(eye.z * 100) : null };
  if (JSON.stringify(state) !== reported) {
    reported = JSON.stringify(state);
    window.dispatchEvent(new CustomEvent("window-state", { detail: state }));
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
