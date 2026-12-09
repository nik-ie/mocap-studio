// Builds figures for the two kinds of motion the app shows:
// - live landmarks straight from the tracker (33 body points plus 21 per hand), and
// - the solved export skeleton from a take preview (joints with parents).
import type { LiveFrame, Preview } from "$lib/types";
import { Figure, type Bone, type Side } from "./figure";

// Landmark indices for the live figure.
const LEFT_POSE = new Set([1, 2, 3, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31]);
const FACE_SKIP = new Set([1, 2, 3, 4, 5, 6, 9, 10]); // eyes and mouth: too small to draw usefully
const FEET = [27, 28, 29, 30, 31, 32];
const N_POSE = 33, N_HAND = 21, N_LIVE = N_POSE + 2 * N_HAND;

const poseSide = (i: number): Side => i === 0 ? "centre" : LEFT_POSE.has(i) ? "left" : "right";

export function liveFigure(edges: { pose: [number, number][]; hand: [number, number][] }) {
  const sides: Side[] = [];
  const radius: number[] = [];
  for (let i = 0; i < N_POSE; i++) {
    sides.push(poseSide(i));
    radius.push(FACE_SKIP.has(i) || (i >= 17 && i <= 22) ? 0 : i === 0 ? 0.045 : 0.026);
  }
  for (const side of ["left", "right"] as const) for (let i = 0; i < N_HAND; i++) {
    sides.push(side);
    radius.push(i === 0 ? 0 : 0.008);
  }
  const bones: Bone[] = [];
  for (const [a, b] of edges.pose) {
    if (FACE_SKIP.has(a) || FACE_SKIP.has(b)) continue;
    // The body's coarse hand points are hidden; the hand model draws hands.
    if ([17, 18, 19, 20, 21, 22].includes(a) || [17, 18, 19, 20, 21, 22].includes(b)) continue;
    const side: Side = poseSide(a) === poseSide(b) ? poseSide(a) : "centre";
    bones.push({ a, b, radius: a === 0 || b === 0 ? 0.012 : 0.018, side });
  }
  ["left", "right"].forEach((side, k) => {
    for (const [a, b] of edges.hand) bones.push({ a: N_POSE + k * N_HAND + a, b: N_POSE + k * N_HAND + b, radius: 0.006, side: side as Side });
  });
  return new LiveRig(new Figure(sides, bones, radius));
}

/** Places a live frame's landmarks in the stage: Y-up metres, feet on the floor. */
export class LiveRig {
  points = new Float32Array(N_LIVE * 3);
  target = new Float32Array(N_LIVE * 3);
  visible = new Uint8Array(N_LIVE);
  private hasPose = false;

  constructor(public figure: Figure) {}

  /** Copy a tracked frame into the target pose. */
  set(frame: LiveFrame | null) {
    this.visible.fill(0);
    if (!frame?.pose) {
      this.hasPose = false;
      return;
    }
    const w = frame.pose.world, img = frame.pose.image;
    let floor = Infinity;
    for (const i of FEET) floor = Math.min(floor, -w[i][1]);
    // Travel from the camera-space root, relative to a nominal 3 m from the camera.
    const rx = frame.root ? frame.root[0] : 0;
    const rz = frame.root ? 3 - frame.root[2] : 0;
    for (let i = 0; i < N_POSE; i++) {
      this.target[3 * i] = w[i][0] + rx;
      this.target[3 * i + 1] = -w[i][1] - floor;
      this.target[3 * i + 2] = -w[i][2] + rz;
      this.visible[i] = img[i][2] > 0.3 ? 1 : 0;
    }
    (["left", "right"] as const).forEach((side, k) => {
      const hand = frame.hands[side];
      const wrist = k === 0 ? 15 : 16;
      if (!hand) return;
      const base = N_POSE + k * N_HAND;
      const [hx, hy, hz] = hand.world[0];
      for (let i = 0; i < N_HAND; i++) {
        const [x, y, z] = hand.world[i];
        this.target[3 * (base + i)] = this.target[3 * wrist] + (x - hx);
        this.target[3 * (base + i) + 1] = this.target[3 * wrist + 1] - (y - hy);
        this.target[3 * (base + i) + 2] = this.target[3 * wrist + 2] - (z - hz);
        this.visible[base + i] = 1;
      }
    });
    if (!this.hasPose) this.points.set(this.target);
    this.hasPose = true;
  }

  /** Ease towards the target (tracking arrives at 15-30 Hz; drawing runs at 60). */
  update(dt: number) {
    const a = 1 - Math.exp(-18 * dt);
    for (let i = 0; i < this.points.length; i++) this.points[i] += (this.target[i] - this.points[i]) * a;
    this.figure.update(this.points, i => this.hasPose && this.visible[i] === 1);
  }

  get tracking() {
    return this.hasPose;
  }
}

const sideOf = (name: string): Side => name.startsWith("Left") ? "left" : name.startsWith("Right") ? "right" : "centre";

export function previewFigure(preview: Preview) {
  const sides = preview.joints.map(sideOf);
  const finger = (n: string) => /Hand(Thumb|Index|Middle|Ring|Pinky)/.test(n);
  const radius = preview.joints.map(n => finger(n) ? 0.008 : n === "Head" ? 0.05 : 0.024);
  const bones: Bone[] = [];
  preview.parents.forEach((p, i) => {
    if (p < 0) return;
    const name = preview.joints[i];
    bones.push({ a: p, b: i, radius: finger(name) ? 0.006 : 0.018, side: sideOf(name) });
  });
  return new Figure(sides, bones, radius);
}
