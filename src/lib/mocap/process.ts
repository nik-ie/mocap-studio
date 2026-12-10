// Turns a raw take into clean, evenly sampled motion in a Y-up world, ready for export.
//
// 1. Resample every track to a fixed frame rate (live tracking runs at an uneven rate), filling
//    short gaps by interpolation; parts unseen for longer than `maxGap` stay NaN.
// 2. Recover where the performer is in the room. MediaPipe's world landmarks are centred on the
//    hips, so they carry no travel. Knowing the camera's field of view, the hip offset that
//    makes the world landmarks project onto the image landmarks is a small weighted linear
//    least-squares problem per frame (u·(Z+tz) = f·(X+tx), the same for v and Y).
// 3. Smooth with a zero-phase Gaussian (no lag, unlike a live filter), more strongly for travel,
//    whose depth component is the least certain.
// 4. Convert to a Y-up, right-handed world (the performer faces +Z, their left is +X) with the
//    floor at y = 0, and the take starting over the origin.
import { N_HAND, N_POSE, P } from "./landmarks";
import { nanPercentile, solve3, type Vec3 } from "./linalg";
import type { TakeArrays } from "./take";

const FEET = [P.L_ANKLE, P.R_ANKLE, P.L_HEEL, P.R_HEEL, P.L_TOE, P.R_TOE];
export const ROOT_MODES = ["full", "grounded", "in_place"] as const;
export type RootMode = (typeof ROOT_MODES)[number];

export interface Options {
  fps: number;
  smoothing: number;      // Gaussian sigma in seconds for joints; 0 disables
  root_smoothing: number; // sigma in seconds for travel
  root_mode: RootMode;    // full: camera-solved height; grounded: feet on the floor; in_place: no travel
  fov: number;            // the camera's horizontal field of view, degrees
  max_gap: number;        // seconds a body part may go unseen and still be interpolated
  min_visibility: number; // landmarks less visible than this don't steer the travel solve
}

export const DEFAULT_OPTIONS: Options = {
  fps: 30, smoothing: 0.04, root_smoothing: 0.12, root_mode: "grounded", fov: 65, max_gap: 0.5,
  min_visibility: 0.5,
};

export function options(partial: Partial<Options> = {}): Options {
  const o = { ...DEFAULT_OPTIONS };
  for (const [k, v] of Object.entries(partial)) if (v !== undefined && v !== null) (o as any)[k] = v;
  for (const k of ["fps", "smoothing", "root_smoothing", "fov", "max_gap"] as const) o[k] = Number(o[k]);
  if (!ROOT_MODES.includes(o.root_mode)) throw new Error(`root_mode must be one of ${ROOT_MODES.join(", ")}`);
  if (!(o.fps >= 1 && o.fps <= 240)) throw new Error("fps must be between 1 and 240");
  return o;
}

/** Evenly sampled motion in the Y-up world. NaN marks parts that couldn't be recovered. */
export interface Motion {
  n: number;
  fps: number;
  pose: Float64Array;      // (n, 33, 3) world positions, metres
  hands: Float64Array;     // (n, 2, 21, 3) hand shape: positions relative to the hand, metres
  poseValid: Uint8Array;   // (n)
  handValid: Uint8Array;   // (n, 2)
}

/** Camera-space position (x right, y down, z forward; metres) of the world landmarks' origin,
 *  for one frame of world (33×3) and image (33×3: x, y, visibility) landmarks; null if too few
 *  landmarks are visible. */
export function solveRoot(world: ArrayLike<number>, image: ArrayLike<number>, aspect: number, fov: number,
                          minVisibility = 0.5): Vec3 | null {
  const f = 0.5 / Math.tan((fov * Math.PI) / 180 / 2); // focal length in frame widths
  // Normal equations of the weighted system (rows scaled by visibility).
  const ata = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const atb: Vec3 = [0, 0, 0];
  let used = 0;
  const addRow = (row: Vec3, rhs: number) => {
    for (let r = 0; r < 3; r++) {
      atb[r] += row[r] * rhs;
      for (let c = 0; c < 3; c++) ata[3 * r + c] += row[r] * row[c];
    }
  };
  for (let i = 0; i < N_POSE; i++) {
    const w = image[3 * i + 2];
    if (!(w >= minVisibility)) continue;
    used++;
    const X = world[3 * i], Y = world[3 * i + 1], Z = world[3 * i + 2];
    const u = image[3 * i] - 0.5, v = (image[3 * i + 1] - 0.5) / aspect;
    addRow([f * w, 0, -u * w], (u * Z - f * X) * w);
    addRow([0, f * w, -v * w], (v * Z - f * Y) * w);
  }
  if (used < 6) return null;
  const t = solve3(ata, atb);
  return t && t[2] > 0.2 ? t : null;
}

/** numpy's searchsorted (side "left"): the first index whose value is >= x. */
function searchSorted(sorted: ArrayLike<number>, x: number) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < x) lo = m + 1; else hi = m;
  }
  return lo;
}

const isClose = (a: number, b: number) => Math.abs(a - b) <= 1e-8 + 1e-5 * Math.abs(b);

/** Linearly resample a track of `k` values per frame at `times`, using only frames where
 *  `valid`. Outputs inside a gap longer than maxGap, or outside the sampled span, are NaN. */
export function resample(t: ArrayLike<number>, values: Float64Array, k: number, valid: ArrayLike<number>,
                         times: Float64Array, maxGap: number): { values: Float64Array; valid: Uint8Array } {
  const m = times.length;
  const out = new Float64Array(m * k).fill(NaN);
  const ok = new Uint8Array(m);
  const idx: number[] = [];
  for (let i = 0; i < t.length; i++) if (valid[i]) idx.push(i);
  if (!idx.length) return { values: out, valid: ok };
  const tv = idx.map(i => t[i]);
  for (let j = 0; j < m; j++) {
    const x = times[j];
    const after = searchSorted(tv, x);
    const prev = tv[Math.min(Math.max(after - 1, 0), tv.length - 1)];
    const next = tv[Math.min(after, tv.length - 1)];
    const exact = isClose(prev, x) || isClose(next, x);
    const inside = x >= tv[0] - 1e-9 && x <= tv[tv.length - 1] + 1e-9;
    if (!(inside && (exact || next - prev <= maxGap))) continue;
    ok[j] = 1;
    // np.interp: clamp outside, else interpolate between the samples around x.
    let a: number, b: number;
    if (tv.length === 1 || x <= tv[0]) a = b = 0;
    else if (x >= tv[tv.length - 1]) a = b = tv.length - 1;
    else {
      b = searchSorted(tv, x);
      a = tv[b] === x ? b : b - 1;
    }
    const ra = idx[a] * k, rb = idx[b] * k;
    for (let c = 0; c < k; c++) {
      const va = values[ra + c], vb = values[rb + c];
      out[j * k + c] = a === b ? va : ((vb - va) / (tv[b] - tv[a])) * (x - tv[a]) + va;
    }
  }
  return { values: out, valid: ok };
}

/** Zero-phase Gaussian smoothing over frames that ignores (and keeps) invalid frames. */
export function gaussianSmooth(x: Float64Array, k: number, valid: ArrayLike<number>, sigmaFrames: number): Float64Array {
  const n = x.length / k;
  if (sigmaFrames <= 0.3 || n < 3) return x;
  const r = Math.ceil(3 * sigmaFrames);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigmaFrames) ** 2));
  const out = new Float64Array(n * k).fill(NaN);
  for (let j = 0; j < n; j++) {
    if (!valid[j]) continue;
    let wsum = 0;
    const acc = new Float64Array(k);
    for (let i = 0; i < kernel.length; i++) {
      const src = j + i - r;
      if (src < 0 || src >= n || !valid[src]) continue;
      wsum += kernel[i];
      for (let c = 0; c < k; c++) acc[c] += kernel[i] * x[src * k + c];
    }
    for (let c = 0; c < k; c++) out[j * k + c] = acc[c] / wsum;
  }
  return out;
}

/** Where `valid` is false, take the value of the nearest valid frame (ties go later). */
function fillNearest(x: Float64Array, k: number, valid: ArrayLike<number>) {
  const n = x.length / k;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) if (valid[i]) idx.push(i);
  if (idx.length === n || !idx.length) return x;
  const out = x.slice();
  for (let i = 0; i < n; i++) {
    if (valid[i]) continue;
    const s = searchSorted(idx, i);
    const nearest = idx[Math.min(Math.max(s, 0), idx.length - 1)];
    const before = idx[Math.min(Math.max(s - 1, 0), idx.length - 1)];
    const pick = Math.abs(before - i) < Math.abs(nearest - i) ? before : nearest;
    for (let c = 0; c < k; c++) out[i * k + c] = x[pick * k + c];
  }
  return out;
}

/** MediaPipe/camera axes (x right, y down, z away) to Y-up facing the camera, in place. */
function toYUp(p: Float64Array) {
  for (let i = 0; i < p.length; i += 3) { p[i + 1] = -p[i + 1]; p[i + 2] = -p[i + 2]; }
  return p;
}

export function prepare(take: TakeArrays, opts: Options): Motion {
  if (take.n === 0) throw new Error("the take has no frames");
  const t = Array.from(take.t, x => x - take.t[0]);
  const duration = t[t.length - 1];
  const count = duration > 0 ? Math.ceil((duration + 1e-9) / (1 / opts.fps)) : 1;
  const step = 1 / opts.fps; // as numpy's arange: start + i·step
  const times = Float64Array.from({ length: count }, (_, i) => i * step);
  const m = times.length;
  const PK = N_POSE * 3, HK = N_HAND * 3;

  const poseSeen = new Uint8Array(take.n);
  const roots = new Float64Array(take.n * 3).fill(NaN);
  const rootSeen = new Uint8Array(take.n);
  for (let i = 0; i < take.n; i++) {
    const w = take.poseWorld.subarray(i * PK, (i + 1) * PK);
    poseSeen[i] = w.some(Number.isNaN) ? 0 : 1;
    if (!poseSeen[i]) continue;
    const root = solveRoot(w, take.poseImage.subarray(i * PK, (i + 1) * PK), take.aspect, opts.fov, opts.min_visibility);
    if (root) { roots.set(root, i * 3); rootSeen[i] = 1; }
  }

  let { values: pose, valid: poseValid } = resample(t, take.poseWorld, PK, poseSeen, times, opts.max_gap);
  let { values: root, valid: rootValid } = resample(t, roots, 3, rootSeen, times, opts.max_gap);
  const hands = new Float64Array(m * 2 * HK).fill(NaN);
  const handValid = new Uint8Array(m * 2);
  const sigma = opts.smoothing * opts.fps;
  for (let k = 0; k < 2; k++) {
    const track = new Float64Array(take.n * HK);
    const seen = new Uint8Array(take.n);
    for (let i = 0; i < take.n; i++) {
      const h = take.handWorld.subarray((i * 2 + k) * HK, (i * 2 + k + 1) * HK);
      track.set(h, i * HK);
      seen[i] = h.some(Number.isNaN) ? 0 : 1;
    }
    const r = resample(t, track, HK, seen, times, opts.max_gap);
    const smooth = gaussianSmooth(r.values, HK, r.valid, sigma);
    for (let i = 0; i < m; i++) {
      hands.set(smooth.subarray(i * HK, (i + 1) * HK), (i * 2 + k) * HK);
      handValid[i * 2 + k] = r.valid[i];
    }
  }

  pose = gaussianSmooth(pose, PK, poseValid, sigma);
  root = gaussianSmooth(root, 3, rootValid, Math.max(opts.root_smoothing, opts.smoothing) * opts.fps);
  // Where travel couldn't be solved but the pose is known, hold the nearest solved position.
  root = fillNearest(root, 3, rootValid);
  if (root.every(Number.isNaN)) for (let i = 0; i < m; i++) root.set([0, 0, 3], i * 3);

  toYUp(pose); toYUp(root); toYUp(hands);

  const anyPose = poseValid.some(v => v);
  // Lowest foot point per frame, relative to the hips.
  const footLow = Float64Array.from({ length: m }, (_, i) => {
    if (!anyPose) return 0;
    let low = NaN;
    for (const j of FEET) {
      const y = pose[i * PK + 3 * j + 1];
      if (!Number.isNaN(y) && !(y >= low)) low = y;
    }
    return low;
  });
  if (opts.root_mode === "full") {
    let floor = 0;
    if (anyPose) {
      const lows = Float64Array.from({ length: m }, (_, i) => {
        let low = NaN;
        for (const j of FEET) {
          const y = pose[i * PK + 3 * j + 1] + root[3 * i + 1];
          if (!Number.isNaN(y) && !(y >= low)) low = y;
        }
        return low;
      });
      floor = nanPercentile(lows, 5);
    }
    for (let i = 0; i < m; i++) root[3 * i + 1] -= floor;
  } else {
    for (let i = 0; i < m; i++) root[3 * i + 1] = -footLow[i];
  }
  if (opts.root_mode === "in_place") {
    for (let i = 0; i < m; i++) { root[3 * i] = 0; root[3 * i + 2] = 0; }
  } else {
    const first = anyPose ? poseValid.indexOf(1) : 0;
    const sx = root[3 * first], sz = root[3 * first + 2];
    for (let i = 0; i < m; i++) { root[3 * i] -= sx; root[3 * i + 2] -= sz; }
  }

  for (let i = 0; i < m; i++) {
    for (let j = 0; j < N_POSE; j++)
      for (let c = 0; c < 3; c++) {
        const at = i * PK + 3 * j + c;
        pose[at] = poseValid[i] ? pose[at] + root[3 * i + c] : NaN;
      }
  }
  return { n: m, fps: opts.fps, pose, hands, poseValid, handValid };
}
