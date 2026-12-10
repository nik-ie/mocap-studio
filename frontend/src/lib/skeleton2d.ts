// The body's lines for drawing a tracked pose flat over a picture, split by side (left cyan,
// right orange, centre neutral, as in the 3D figure). The face and the body model's coarse hand
// points are left out: they're too small to read at this size.
export type Edge = [number, number];

const LEFT = new Set([11, 13, 15, 23, 25, 27, 29, 31]);
const COARSE_HAND = (i: number) => i >= 17 && i <= 22;

export function bodyEdges(edges: Edge[]) {
  const body = edges.filter(([a, b]) => a >= 11 && b >= 11 && !COARSE_HAND(a) && !COARSE_HAND(b));
  return {
    left: body.filter(([a, b]) => LEFT.has(a) && LEFT.has(b)),
    right: body.filter(([a, b]) => !LEFT.has(a) && !LEFT.has(b)),
    centre: body.filter(([a, b]) => LEFT.has(a) !== LEFT.has(b)),
  };
}

/** Joints worth a dot: nose, shoulders, elbows, wrists, hips, knees, ankles. */
export const KEY_JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
