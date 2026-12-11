// Quality measures for a recorded take, needing no ground truth: how often each part was seen,
// how much frame-to-frame jitter the clean-up removes, how much the raw bone lengths wander
// (which a fixed-length rig removes by construction), and how closely the solved rig's joints
// follow the landmarks they were solved from. Run over exported takes with `pnpm evaluate`.
import { N_POSE, P } from "./landmarks";
import { len, nanMedian, nanPercentile, sub, type Vec3 } from "./linalg";
import { options, prepare, type Motion } from "./process";
import { positions, solve } from "./skeleton";
import { arraysFromDocument, type TakeDocument } from "./take";

/** Body landmarks used for jitter: shoulders, elbows, wrists, hips, knees, ankles. */
const LIMBS = [P.L_SHOULDER, P.R_SHOULDER, P.L_ELBOW, P.R_ELBOW, P.L_WRIST, P.R_WRIST,
               P.L_HIP, P.R_HIP, P.L_KNEE, P.R_KNEE, P.L_ANKLE, P.R_ANKLE];
const BONES: Record<string, [number, number][]> = {
  "upper arm": [[P.L_SHOULDER, P.L_ELBOW], [P.R_SHOULDER, P.R_ELBOW]],
  forearm: [[P.L_ELBOW, P.L_WRIST], [P.R_ELBOW, P.R_WRIST]],
  thigh: [[P.L_HIP, P.L_KNEE], [P.R_HIP, P.R_KNEE]],
  shin: [[P.L_KNEE, P.L_ANKLE], [P.R_KNEE, P.R_ANKLE]],
};
/** Rig joints and the landmark each sits on. */
const FIT: [string, number][] = [
  ["LeftForeArm", P.L_ELBOW], ["RightForeArm", P.R_ELBOW], ["LeftHand", P.L_WRIST], ["RightHand", P.R_WRIST],
  ["LeftLeg", P.L_KNEE], ["RightLeg", P.R_KNEE], ["LeftFoot", P.L_ANKLE], ["RightFoot", P.R_ANKLE],
];

export interface Evaluation {
  name: string;
  seconds: number;
  frames: number;
  coverage: { body: number; left: number; right: number };
  /** Median joint acceleration (m/s²) without and with the clean-up: limbs relative to the hips,
   *  and the hips' travel through the room. Real movement contributes too, so the drop is what
   *  smoothing removes, mostly high-frequency noise. */
  jitter: { limbsRaw: number; limbsSmoothed: number; travelRaw: number; travelSmoothed: number };
  /** Coefficient of variation of raw bone lengths over the take, percent. */
  boneVariation: Record<string, number>;
  /** Distance between solved rig joints and their landmarks (relative to the hips), mm. */
  fit: { median: number; p95: number };
}

const point = (pose: Float64Array, f: number, j: number): Vec3 =>
  [pose[(f * N_POSE + j) * 3], pose[(f * N_POSE + j) * 3 + 1], pose[(f * N_POSE + j) * 3 + 2]];
const hipMid = (pose: Float64Array, f: number): Vec3 => {
  const a = point(pose, f, P.L_HIP), b = point(pose, f, P.R_HIP);
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
};

/** Median magnitude of the second difference of a track, as an acceleration. */
function acceleration(m: Motion, track: (f: number) => Vec3): number {
  const out: number[] = [];
  for (let f = 1; f + 1 < m.n; f++) {
    if (!m.poseValid[f - 1] || !m.poseValid[f] || !m.poseValid[f + 1]) continue;
    const [a, b, c] = [track(f - 1), track(f), track(f + 1)];
    out.push(len([a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1], a[2] - 2 * b[2] + c[2]]) * m.fps * m.fps);
  }
  return nanMedian(out);
}

function jitter(m: Motion) {
  const limbs = LIMBS.map(j => acceleration(m, f => sub(point(m.pose, f, j), hipMid(m.pose, f))));
  return { limbs: nanMedian(limbs), travel: acceleration(m, f => hipMid(m.pose, f)) };
}

const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function evaluate(doc: TakeDocument): Evaluation {
  const take = arraysFromDocument(doc);
  const n = Math.max(doc.frames.length, 1);
  const share = (k: "body" | "left" | "right") =>
    r(doc.frames.filter(f => (k === "body" ? f.pose : f.hands?.[k])).length / n, 3);

  const raw = prepare(take, options({ smoothing: 0, root_smoothing: 0 }));
  const smooth = prepare(take, options());
  const jr = jitter(raw), js = jitter(smooth);

  const boneVariation: Record<string, number> = {};
  for (const [bone, pairs] of Object.entries(BONES)) {
    const cvs = pairs.map(([a, b]) => {
      const lengths = doc.frames.filter(f => f.pose).map(f => len(sub(f.pose!.world[a] as Vec3, f.pose!.world[b] as Vec3)));
      const mean = lengths.reduce((s, x) => s + x, 0) / lengths.length;
      const sd = Math.sqrt(lengths.reduce((s, x) => s + (x - mean) ** 2, 0) / lengths.length);
      return sd / mean;
    });
    boneVariation[bone] = r((100 * (cvs[0] + cvs[1])) / 2, 1);
  }

  const solved = solve(smooth);
  const fk = positions(solved);
  const hips = solved.rig.index("Hips");
  const errors: number[] = [];
  for (let f = 0; f < smooth.n; f++) {
    if (!smooth.poseValid[f]) continue;
    const mid = hipMid(smooth.pose, f);
    for (const [joint, landmark] of FIT) {
      const rig = sub(fk[f][solved.rig.index(joint)], fk[f][hips]);
      const lm = sub(point(smooth.pose, f, landmark), mid);
      errors.push(len(sub(rig, lm)) * 1000);
    }
  }

  return {
    name: doc.name, seconds: r(doc.duration, 1), frames: doc.frames.length,
    coverage: { body: share("body"), left: share("left"), right: share("right") },
    jitter: { limbsRaw: r(jr.limbs), limbsSmoothed: r(js.limbs), travelRaw: r(jr.travel), travelSmoothed: r(js.travel) },
    boneVariation,
    fit: { median: r(nanMedian(errors), 0), p95: r(nanPercentile(errors, 95), 0) },
  };
}
