// Solves landmark motion onto a humanoid rig of joint rotations.
//
// The rig uses Mixamo-style bone names (Hips, Spine, Spine1, LeftArm, LeftHandIndex1, ...), which
// retargeting tools (Blender add-ons, Unity Humanoid, MotionBuilder, Rokoko Retargeting) map
// automatically. Its rest pose is a T-pose, Y up, facing +Z, the performer's left on +X, palms
// down, with bone lengths measured from the take, so the BVH plays back at the performer's size.
//
// How a rotation is found: for every joint a local frame is built from landmarks: a primary axis
// along the bone and a secondary axis that fixes its twist (the elbow's bend for the upper arm,
// the knuckle line for the hand, ...). The same function, run on the rest pose's own landmarks,
// gives the rest frame, so the joint's global rotation is simply measured · restᵀ, and its BVH
// (local) rotation is parentᵀ · global. Running one function on both guarantees the two frames
// agree on which axis is which. Where a twist is ill-defined (a straight arm has no bend plane),
// the secondary axis blends smoothly over to a fallback that agrees with the bend in the rest pose.
import { H, N_HAND, N_POSE, P } from "./landmarks";
import {
  add, apply, applyT, basis, cross, len, mid, midRotation, mul, nanMedian, normalize, perp, scale,
  sub, transpose, type Mat3, type Vec3,
} from "./linalg";
import type { Motion } from "./process";

// Left hand template in the hand's own frame (metres): c1 wrist→middle knuckle, c2 towards the
// index side, c3 = c1 × c2. Used when the take never saw a hand.
const DEFAULT_HAND: Vec3[] = [
  [0, 0, 0],
  [0.025, 0.025, 0.012], [0.050, 0.045, 0.018], [0.072, 0.058, 0.018], [0.095, 0.068, 0.016],
  [0.092, 0.024, 0], [0.132, 0.028, 0], [0.157, 0.030, 0], [0.179, 0.031, 0],
  [0.095, 0, 0], [0.140, 0, 0], [0.168, 0, 0], [0.192, 0, 0],
  [0.088, -0.019, 0], [0.130, -0.022, 0], [0.156, -0.024, 0], [0.179, -0.025, 0],
  [0.079, -0.037, 0], [0.111, -0.042, 0], [0.131, -0.045, 0], [0.151, -0.047, 0],
];
const mirror = (shape: Vec3[]): Vec3[] => shape.map(([x, y, z]) => [x, y, -z]);

/** Secondary axis: the bend direction when the joint is bent, else the fallback direction. */
function blend(bend: Vec3, fallback: Vec3, axis: Vec3): Vec3 {
  const bendP = perp(bend, axis);
  const s = len(bendP) / Math.max(len(bend), 1e-9);
  const w = Math.min(Math.max((s - 0.08) / 0.22, 0), 1); // straight below ~5°, bend-driven above ~17°
  return add(scale(normalize(bendP), w), scale(normalize(perp(fallback, axis)), 1 - w));
}

/** The landmarks of one frame, Y-up: pose (33) and both hands (21 each, relative positions). */
export class Marks {
  constructor(public pose: Vec3[], public hands: [Vec3[], Vec3[]], public handValid: [boolean, boolean]) {}

  p(i: number) { return this.pose[i]; }
  mid(i: number, j: number) { return mid(this.pose[i], this.pose[j]); }

  /** [along, across] for a hand: wrist→knuckles and pinky→index knuckle, from the hand model
   *  where it was seen, else from the pose model's coarse hand points. */
  handAxes(side: "Left" | "Right"): [Vec3, Vec3] {
    const k = side === "Left" ? 0 : 1;
    if (this.handValid[k]) {
      const h = this.hands[k];
      return [sub(h[H.MIDDLE_MCP], h[H.WRIST]), sub(h[H.INDEX_MCP], h[H.PINKY_MCP])];
    }
    const [wr, pinky, index] = k === 0 ? [P.L_WRIST, P.L_PINKY, P.L_INDEX] : [P.R_WRIST, P.R_PINKY, P.R_INDEX];
    return [sub(mid(this.p(pinky), this.p(index)), this.p(wr)), sub(this.p(index), this.p(pinky))];
  }
}

export interface Joint {
  name: string;
  parent: number | null;
  offset: Vec3;                        // rest position relative to the parent, metres
  /** Measured frame from landmarks; null to follow the parent; "spine" for halfway between the
   *  hips and the chest. */
  frame: ((m: Marks) => Mat3) | "spine" | null;
  end: Vec3 | null;                    // end-site offset for leaf joints
  hand: "Left" | "Right" | null;       // set for joints driven by the hand model
}

export class Rig {
  joints: Joint[] = [];

  add(name: string, parent: string | null, offset: Vec3, frame: Joint["frame"] = null,
      end: Vec3 | null = null, hand: Joint["hand"] = null) {
    this.joints.push({ name, parent: parent === null ? null : this.index(parent), offset, frame, end, hand });
  }

  index(name: string) {
    const i = this.joints.findIndex(j => j.name === name);
    if (i < 0) throw new Error(`no joint ${name}`);
    return i;
  }
}

export interface Proportions {
  hipHalf: number; shoulderHalf: number; torso: number; neck: number; earHalf: number;
  upperArm: number; forearm: number; thigh: number; shin: number; foot: number;
  hands: [Vec3[], Vec3[]]; // each hand's landmarks in its own frame
}

export function defaultProportions(): Proportions {
  return { hipHalf: 0.1, shoulderHalf: 0.18, torso: 0.5, neck: 0.2, earHalf: 0.075, upperArm: 0.28,
           forearm: 0.25, thigh: 0.42, shin: 0.4, foot: 0.17, hands: [DEFAULT_HAND, mirror(DEFAULT_HAND)] };
}

const ankleHeight = (pr: Proportions) => 0.4 * pr.foot;

const vec = (a: Float64Array, at: number): Vec3 => [a[at], a[at + 1], a[at + 2]];
const poseOf = (m: Motion, i: number): Vec3[] =>
  Array.from({ length: N_POSE }, (_, j) => vec(m.pose, (i * N_POSE + j) * 3));
const handOf = (m: Motion, i: number, k: number): Vec3[] =>
  Array.from({ length: N_HAND }, (_, j) => vec(m.hands, ((i * 2 + k) * N_HAND + j) * 3));

/** Median bone lengths over the take, averaged left/right so the rig is symmetric. */
export function measure(motion: Motion): Proportions {
  const pr = defaultProportions();
  const frames: Vec3[][] = [];
  for (let i = 0; i < motion.n; i++) if (motion.poseValid[i]) frames.push(poseOf(motion, i));
  if (frames.length) {
    const median = (f: (p: Vec3[]) => number) => nanMedian(frames.map(f));
    const length = (a: number, b: number) => median(p => len(sub(p[a], p[b])));
    pr.hipHalf = length(P.L_HIP, P.R_HIP) / 2;
    pr.shoulderHalf = length(P.L_SHOULDER, P.R_SHOULDER) / 2;
    pr.torso = median(p => len(sub(mid(p[P.L_SHOULDER], p[P.R_SHOULDER]), mid(p[P.L_HIP], p[P.R_HIP]))));
    pr.neck = median(p => len(sub(mid(p[P.L_EAR], p[P.R_EAR]), mid(p[P.L_SHOULDER], p[P.R_SHOULDER]))));
    pr.earHalf = length(P.L_EAR, P.R_EAR) / 2;
    pr.upperArm = (length(P.L_SHOULDER, P.L_ELBOW) + length(P.R_SHOULDER, P.R_ELBOW)) / 2;
    pr.forearm = (length(P.L_ELBOW, P.L_WRIST) + length(P.R_ELBOW, P.R_WRIST)) / 2;
    pr.thigh = (length(P.L_HIP, P.L_KNEE) + length(P.R_HIP, P.R_KNEE)) / 2;
    pr.shin = (length(P.L_KNEE, P.L_ANKLE) + length(P.R_KNEE, P.R_ANKLE)) / 2;
    pr.foot = (length(P.L_ANKLE, P.L_TOE) + length(P.R_ANKLE, P.R_TOE)) / 2;
  }

  // Hands: median landmark positions in the hand's own frame, per side; a side never seen
  // mirrors the other, and with neither the template is scaled to the forearm.
  const shapes: (Vec3[] | null)[] = [null, null];
  for (let k = 0; k < 2; k++) {
    const locals: Vec3[][] = [];
    for (let i = 0; i < motion.n; i++) {
      if (!motion.handValid[i * 2 + k]) continue;
      const h = handOf(motion, i, k);
      const f = basis(sub(h[H.MIDDLE_MCP], h[H.WRIST]), sub(h[H.INDEX_MCP], h[H.PINKY_MCP]));
      locals.push(h.map(p => applyT(f, sub(p, h[0]))));
    }
    if (locals.length >= 3)
      shapes[k] = Array.from({ length: N_HAND }, (_, j) =>
        [0, 1, 2].map(c => nanMedian(locals.map(l => l[j][c]))) as Vec3);
  }
  if (!shapes[0] && shapes[1]) shapes[0] = mirror(shapes[1]);
  if (!shapes[1] && shapes[0]) shapes[1] = mirror(shapes[0]);
  if (!shapes[0]) {
    const s = pr.forearm / 0.25;
    pr.hands = [DEFAULT_HAND.map(p => scale(p, s)), mirror(DEFAULT_HAND).map(p => scale(p, s))];
  } else {
    pr.hands = [shapes[0], shapes[1]!];
  }
  return pr;
}

/** Landmarks of the T-pose the rig is built in, with the same layout as tracked landmarks. */
export function restMarks(pr: Proportions): Marks {
  const pose: Vec3[] = Array.from({ length: N_POSE }, () => [0, 0, 0]);
  const hipY = pr.thigh + pr.shin + ankleHeight(pr);
  for (const [sign, [hip, knee, ankle, heel, toe]] of [
    [1, [P.L_HIP, P.L_KNEE, P.L_ANKLE, P.L_HEEL, P.L_TOE]],
    [-1, [P.R_HIP, P.R_KNEE, P.R_ANKLE, P.R_HEEL, P.R_TOE]],
  ] as [number, number[]][]) {
    pose[hip] = [sign * pr.hipHalf, hipY, 0];
    pose[knee] = sub(pose[hip], [0, pr.thigh, 0]);
    pose[ankle] = sub(pose[knee], [0, pr.shin, 0]);
    const reach = Math.sqrt(Math.max(pr.foot ** 2 - ankleHeight(pr) ** 2, 1e-4));
    pose[toe] = add(pose[ankle], [0, -ankleHeight(pr), reach]);
    pose[heel] = add(pose[ankle], [0, -ankleHeight(pr), -0.05]);
  }
  const shY = hipY + pr.torso;
  const hands: [Vec3[], Vec3[]] = [[], []];
  ([
    [1, [P.L_SHOULDER, P.L_ELBOW, P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB]],
    [-1, [P.R_SHOULDER, P.R_ELBOW, P.R_WRIST, P.R_PINKY, P.R_INDEX, P.R_THUMB]],
  ] as [number, number[]][]).forEach(([sign, [sh, el, wr, pinky, index, thumb]], k) => {
    pose[sh] = [sign * pr.shoulderHalf, shY, 0];
    pose[el] = add(pose[sh], [sign * pr.upperArm, 0, 0]);
    pose[wr] = add(pose[el], [sign * pr.forearm, 0, 0]);
    // Palms down: the hand runs along ±X with its index side forward (+Z).
    const frame = basis([sign, 0, 0], [0, 0, 1]);
    const measured = pr.hands[k];
    const shape = measured.map(p => [...p] as Vec3);
    // Straighten the fingers along the hand, keeping their measured lengths.
    for (const [name, chain] of H.FINGERS) {
      if (name === "Thumb") continue;
      for (let c = 0; c + 1 < chain.length; c++) {
        const [a, b] = [chain[c], chain[c + 1]];
        shape[b] = add(shape[a], [len(sub(measured[b], measured[a])), 0, 0]);
      }
    }
    hands[k] = shape.map(p => apply(frame, p));
    pose[pinky] = add(pose[wr], hands[k][H.PINKY_MCP]);
    pose[index] = add(pose[wr], hands[k][H.INDEX_MCP]);
    pose[thumb] = add(pose[wr], hands[k][4]);
  });
  const earMid: Vec3 = [0, shY + pr.neck, 0];
  pose[P.L_EAR] = add(earMid, [pr.earHalf, 0, 0]);
  pose[P.R_EAR] = sub(earMid, [pr.earHalf, 0, 0]);
  pose[P.NOSE] = add(earMid, [0, -0.02, 0.1]);
  return new Marks(pose, hands, [true, true]);
}

export function buildRig(pr: Proportions): Rig {
  const rest = restMarks(pr);
  const rp = rest.pose, rh = rest.hands;
  const rig = new Rig();
  const hipMid = mid(rp[P.L_HIP], rp[P.R_HIP]);
  const shMid = mid(rp[P.L_SHOULDER], rp[P.R_SHOULDER]);
  const earMid = mid(rp[P.L_EAR], rp[P.R_EAR]);
  const up = (m: Marks) => sub(m.mid(P.L_SHOULDER, P.R_SHOULDER), m.mid(P.L_HIP, P.R_HIP));
  const ears = (m: Marks) => m.mid(P.L_EAR, P.R_EAR);

  rig.add("Hips", null, hipMid, m => basis(sub(m.p(P.L_HIP), m.p(P.R_HIP)), up(m)));
  rig.add("Spine", "Hips", [0, 0.1 * pr.torso, 0], "spine");
  rig.add("Spine1", "Spine", [0, 0.45 * pr.torso, 0], m => basis(sub(m.p(P.L_SHOULDER), m.p(P.R_SHOULDER)), up(m)));
  const neckOff = sub(shMid, add(hipMid, [0, 0.55 * pr.torso, 0]));
  rig.add("Neck", "Spine1", neckOff,
    m => basis(sub(ears(m), m.mid(P.L_SHOULDER, P.R_SHOULDER)), sub(m.p(P.NOSE), ears(m))));
  rig.add("Head", "Neck", sub(earMid, shMid), m => basis(sub(m.p(P.L_EAR), m.p(P.R_EAR)), sub(m.p(P.NOSE), ears(m))),
    [0, 1.6 * pr.earHalf, 0]);

  for (const [side, k, [sh, el, wr]] of [
    ["Left", 0, [P.L_SHOULDER, P.L_ELBOW, P.L_WRIST]],
    ["Right", 1, [P.R_SHOULDER, P.R_ELBOW, P.R_WRIST]],
  ] as ["Left" | "Right", number, number[]][]) {
    rig.add(`${side}Shoulder`, "Spine1", neckOff); // follows the chest
    rig.add(`${side}Arm`, `${side}Shoulder`, sub(rp[sh], shMid), m => basis(
      sub(m.p(el), m.p(sh)),
      blend(sub(m.p(wr), m.p(el)), m.handAxes(side)[1], normalize(sub(m.p(el), m.p(sh))))));
    rig.add(`${side}ForeArm`, `${side}Arm`, sub(rp[el], rp[sh]), m => basis(sub(m.p(wr), m.p(el)), m.handAxes(side)[1]));
    rig.add(`${side}Hand`, `${side}ForeArm`, sub(rp[wr], rp[el]), m => basis(...m.handAxes(side)));
    for (const [name, chain] of H.FINGERS) {
      let parent = `${side}Hand`;
      // Joint n sits on landmark chain[n-1] and points at chain[n]; the hand's rest landmarks
      // are relative to the wrist, i.e. to the Hand joint.
      for (let n = 1; n < chain.length; n++) {
        const a = chain[n - 1], b = chain[n];
        const origin = n > 1 ? sub(rh[k][a], rh[k][chain[n - 2]]) : rh[k][a];
        const thumb = name === "Thumb";
        const frame = (m: Marks) => {
          const h = m.hands[k];
          const [along, across] = m.handAxes(side);
          // Fingers curl about an axis across the palm, so the palm normal stays perpendicular
          // to the curl and fixes their twist; the thumb curls across the palm, towards the
          // little finger.
          return basis(sub(h[b], h[a]), thumb ? across : cross(along, across));
        };
        rig.add(`${side}Hand${name}${n}`, parent, origin, frame, n === 3 ? sub(rh[k][b], rh[k][a]) : null, side);
        parent = `${side}Hand${name}${n}`;
      }
    }
  }

  for (const [side, [hip, knee, ankle, heel, toe]] of [
    ["Left", [P.L_HIP, P.L_KNEE, P.L_ANKLE, P.L_HEEL, P.L_TOE]],
    ["Right", [P.R_HIP, P.R_KNEE, P.R_ANKLE, P.R_HEEL, P.R_TOE]],
  ] as [string, number[]][]) {
    const fwd = (m: Marks) => sub(m.p(toe), m.p(heel));
    rig.add(`${side}UpLeg`, "Hips", sub(rp[hip], hipMid), m => basis(
      sub(m.p(knee), m.p(hip)),
      // Knees bend forward: the knee leads the line from hip to ankle.
      blend(sub(m.p(knee), m.p(ankle)), fwd(m), normalize(sub(m.p(knee), m.p(hip))))));
    rig.add(`${side}Leg`, `${side}UpLeg`, sub(rp[knee], rp[hip]), m => basis(sub(m.p(ankle), m.p(knee)), fwd(m)));
    rig.add(`${side}Foot`, `${side}Leg`, sub(rp[ankle], rp[knee]), m => basis(sub(m.p(toe), m.p(ankle)), sub(m.p(ankle), m.p(heel))));
    rig.add(`${side}ToeBase`, `${side}Foot`, sub(rp[toe], rp[ankle]), null, [0, 0, 0.04]);
  }
  return rig;
}

export interface Solved {
  rig: Rig;
  fps: number;
  root: Vec3[];     // (n) Hips position, metres
  local: Mat3[][];  // (n, joints) rotation relative to the parent
  glob: Mat3[][];   // (n, joints) world rotation
}

/** World joint positions per frame by forward kinematics, metres. */
export function positions(s: Solved): Vec3[][] {
  return s.glob.map((glob, f) => {
    const pos: Vec3[] = [];
    s.rig.joints.forEach((j, i) => {
      pos[i] = j.parent === null ? s.root[f] : add(pos[j.parent], apply(glob[j.parent], j.offset));
    });
    return pos;
  });
}

export function solve(motion: Motion, pr: Proportions = measure(motion)): Solved {
  const rig = buildRig(pr);
  const rest = restMarks(pr);
  if (!motion.poseValid.some(v => v)) throw new Error("no body was tracked in this take");
  const restFrames = rig.joints.map(j => typeof j.frame === "function" ? j.frame(rest) : null);
  const hips = rig.index("Hips"), chest = rig.index("Spine1");
  const zero = (v: Vec3): Vec3 => v.map(x => Number.isNaN(x) ? 0 : x) as Vec3;

  // Frames where the body wasn't seen hold the last seen pose (or the first, before it).
  const first = motion.poseValid.indexOf(1);
  let held = first;
  const root: Vec3[] = [], local: Mat3[][] = [], globAll: Mat3[][] = [];
  for (let f = 0; f < motion.n; f++) {
    if (motion.poseValid[f]) held = f;
    const marks = new Marks(poseOf(motion, held),
      [handOf(motion, f, 0).map(zero), handOf(motion, f, 1).map(zero)],
      [!!motion.handValid[f * 2], !!motion.handValid[f * 2 + 1]]);
    const glob: Mat3[] = [];
    rig.joints.forEach((j, i) => {
      if (j.frame === "spine") return;
      if (j.frame === null) { glob[i] = glob[j.parent!]; return; }
      // Fingers of an unseen hand stay as in the rest pose, relative to the hand.
      if (j.hand && !marks.handValid[j.hand === "Left" ? 0 : 1]) { glob[i] = glob[j.parent!]; return; }
      glob[i] = mul(j.frame(marks), transpose(restFrames[i]!));
    });
    rig.joints.forEach((j, i) => {
      // Halfway between the hips and the chest.
      if (j.frame === "spine") glob[i] = midRotation(glob[hips], glob[chest]);
    });
    local.push(rig.joints.map((j, i) => j.parent === null ? glob[i] : mul(transpose(glob[j.parent]), glob[i])));
    globAll.push(glob);
    root.push(marks.mid(P.L_HIP, P.R_HIP));
  }
  return { rig, fps: motion.fps, root, local, glob: globAll };
}
