// Grab view: an object you pick up by pinching thumb and index together. While the pinch is held
// the object follows the hand's movement and twist since the pinch began (a relative grab, so it
// never jumps to the hand), scaled up so arm-sized movements carry across the stage. Driven by the
// hand models in avatar.js, so it also works on recorded motion.
import * as THREE from "three";
import { createView } from "./view.js";

const GAIN = 3;            // object metres per metre of hand movement
const SMOOTHING = 15;      // easing rate per second towards the hand-driven pose
const SIZE = 0.5;          // cube edge in metres
const BOUNDS = new THREE.Box3(new THREE.Vector3(-2.5, SIZE / 2, -2.5), new THREE.Vector3(2.5, 3, 2.5));
const HOME = new THREE.Vector3(0, 0.9, 0);
const FACE_COLORS = [0xef5350, 0x26a69a, 0x66bb6a, 0xffca28, 0x42a5f5, 0xab47bc];

const container = document.getElementById("grab3d");
const status = document.getElementById("grab3d-status");
const rotateToggle = document.getElementById("grab-rotate");
const mirrorToggle = document.getElementById("grab-mirror");
const { renderer, scene, camera, controls } = createView(container, {
  camera: [0, 2.2, 7],  // far enough back to see the whole BOUNDS
  target: [0, 1.2, 0], sun: [2, 6, 3], shadow: { left: -4, right: 4, top: 4, bottom: -4 },
});

// A cube with a different colour per face, so its rotation is easy to read.
const faceMats = FACE_COLORS.map(color =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0 }));
const cube = new THREE.Mesh(new THREE.BoxGeometry(SIZE, SIZE, SIZE), faceMats);
cube.castShadow = true;
cube.add(new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry),
  new THREE.LineBasicMaterial({ color: 0x111111 })));
scene.add(cube);

// A line down to the floor helps judge height and depth.
const dropGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const drop = new THREE.Line(dropGeometry, new THREE.LineDashedMaterial({ color: 0x777777, dashSize: 0.05, gapSize: 0.05 }));
scene.add(drop);

const target = { position: HOME.clone(), quaternion: new THREE.Quaternion() };
cube.position.copy(HOME);

let holder = null;   // the Hand currently holding the cube
let lastState = { holding: false, pinching: 0 };  // last reported to the stats pane
const start = { grip: new THREE.Vector3(), orientation: new THREE.Quaternion(),
                position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

document.getElementById("grab-reset").addEventListener("click", () => {
  holder = null;
  target.position.copy(HOME);
  target.quaternion.identity();
});

/** Called every frame by avatar.js with the visible Hand models. */
export function update(hands, dt) {
  if (holder && !(hands.includes(holder) && holder.pinched)) holder = null;
  if (!holder) {
    holder = hands.find(h => h.pinched) ?? null;
    if (holder) {
      start.grip.copy(holder.grip);
      start.orientation.copy(holder.orientation);
      start.position.copy(target.position);
      start.quaternion.copy(target.quaternion);
    }
  }
  if (holder) {
    const move = holder.grip.clone().sub(start.grip);
    if (mirrorToggle.checked) move.x = -move.x;
    target.position.copy(move).multiplyScalar(GAIN).add(start.position);
    BOUNDS.clampPoint(target.position, target.position);
    if (rotateToggle.checked) {
      // The hand's rotation since the pinch began, applied on top of the cube's rotation then.
      const turn = holder.orientation.clone().multiply(start.orientation.clone().invert());
      // Reflecting x maps a rotation's quaternion (x, y, z, w) to (x, -y, -z, w).
      if (mirrorToggle.checked) turn.set(turn.x, -turn.y, -turn.z, turn.w);
      target.quaternion.copy(turn).multiply(start.quaternion);
    }
  }

  const pinching = hands.filter(h => h.pinched).length;
  if (!!holder !== lastState.holding || pinching !== lastState.pinching) {
    lastState = { holding: !!holder, pinching };
    window.dispatchEvent(new CustomEvent("grab-state", { detail: lastState }));
  }

  const a = 1 - Math.exp(-SMOOTHING * dt);
  cube.position.lerp(target.position, a);
  cube.quaternion.slerp(target.quaternion, a);
  faceMats.forEach(m => { m.emissiveIntensity = holder ? 0.35 : 0; });
  const pos = dropGeometry.attributes.position;
  pos.setXYZ(0, cube.position.x, cube.position.y, cube.position.z);
  pos.setXYZ(1, cube.position.x, 0, cube.position.z);
  pos.needsUpdate = true;
  drop.computeLineDistances();

  status.textContent = holder ? "Holding: move or twist your hand, open to let go"
    : hands.length ? "Pinch thumb and index together to grab the cube"
    : "Show a hand (needs Gestures or Sign on)";
  controls.update();
  renderer.render(scene, camera);
}
