// Small fixed-size linear algebra for the solver: 3-vectors as [x, y, z] and 3×3 matrices as
// row-major arrays of 9 numbers. Rotation matrices act on column vectors (v' = M v).

export type Vec3 = [number, number, number];
export type Mat3 = number[]; // length 9, row-major

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function normalize(v: Vec3): Vec3 {
  const n = len(v);
  return n < 1e-9 ? v : scale(v, 1 / n);
}

/** Component of v orthogonal to the unit vector `axis`. */
export const perp = (v: Vec3, axis: Vec3): Vec3 => sub(v, scale(axis, dot(v, axis)));

/** The rotation whose columns are `primary`, `secondary` made orthogonal to it, and their cross. */
export function basis(primary: Vec3, secondary: Vec3): Mat3 {
  const e1 = normalize(primary);
  const e2 = normalize(perp(secondary, e1));
  const e3 = cross(e1, e2);
  return [e1[0], e2[0], e3[0], e1[1], e2[1], e3[1], e1[2], e2[2], e3[2]];
}

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      out[3 * r + c] = a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c];
  return out;
}

export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

export const apply = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

/** Mᵀ v: v expressed in the frame whose axes are M's columns. */
export const applyT = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

// Quaternions [w, x, y, z], for blending rotations.
function toQuat(m: Mat3): [number, number, number, number] {
  const t = m[0] + m[4] + m[8];
  let w, x, y, z;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    w = s / 4; x = (m[7] - m[5]) / s; y = (m[2] - m[6]) / s; z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    w = (m[7] - m[5]) / s; x = s / 4; y = (m[1] + m[3]) / s; z = (m[2] + m[6]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    w = (m[2] - m[6]) / s; x = (m[1] + m[3]) / s; y = s / 4; z = (m[5] + m[7]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    w = (m[3] - m[1]) / s; x = (m[2] + m[6]) / s; y = (m[5] + m[7]) / s; z = s / 4;
  }
  return [w, x, y, z];
}

function fromQuat([w, x, y, z]: number[]): Mat3 {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** The rotation halfway between two rotations (the geodesic midpoint). */
export function midRotation(a: Mat3, b: Mat3): Mat3 {
  const qa = toQuat(a), qb = toQuat(b);
  const sign = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1;
  const q = qa.map((v, i) => v + sign * qb[i]);
  const n = Math.hypot(...q);
  return fromQuat(q.map(v => v / n));
}

const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;

/** BVH "Zrotation Xrotation Yrotation" angles in degrees [z, x, y], with R = Rz · Rx · Ry. */
export function eulerZXY(r: Mat3): Vec3 {
  const x = Math.asin(Math.min(Math.max(r[7], -1), 1));
  const z = Math.atan2(-r[1], r[4]);
  const y = Math.atan2(-r[6], r[8]);
  return [deg(z), deg(x), deg(y)];
}

function axisRotation(axis: 0 | 1 | 2, a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const [i, j] = ([[1, 2], [2, 0], [0, 1]] as const)[axis];
  m[4 * axis] = 1;
  m[3 * i + i] = c; m[3 * j + j] = c;
  m[3 * i + j] = -s; m[3 * j + i] = s;
  return m;
}

/** Inverse of eulerZXY. */
export function matrixZXY([z, x, y]: Vec3): Mat3 {
  return mul(mul(axisRotation(2, rad(z)), axisRotation(0, rad(x))), axisRotation(1, rad(y)));
}

/** Solves the 3×3 system A x = b (A symmetric positive definite here); null if singular. */
export function solve3(a: Mat3, b: Vec3): Vec3 | null {
  const det = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
  if (Math.abs(det) < 1e-14) return null;
  const col = (k: number) => {
    const m = a.slice();
    m[k] = b[0]; m[3 + k] = b[1]; m[6 + k] = b[2];
    return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  };
  return [col(0) / det, col(1) / det, col(2) / det];
}

// NaN-aware statistics, matching numpy's nanmedian / nanpercentile (linear interpolation).
export function nanPercentile(values: ArrayLike<number>, p: number): number {
  const v = Array.from(values).filter(x => !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const pos = ((v.length - 1) * p) / 100;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

export const nanMedian = (values: ArrayLike<number>) => nanPercentile(values, 50);
