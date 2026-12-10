// A take: the raw landmark track of one performance, as recorded live or extracted from a video.
//
// Stored as JSON (the "mocap-studio-take" format, version 2): one entry per tracked frame with
// its time in seconds, the 33 pose landmarks (MediaPipe world coordinates in metres, origin
// between the hips, plus normalised image coordinates and visibility) and up to one left and one
// right hand (21 world + image landmarks each). Frames are kept exactly as tracked, at whatever
// rate the tracker ran; exporters resample them to a fixed rate.
//
// `TakeArrays` holds the same data as flat arrays with NaN wherever a body part wasn't seen,
// which is what the processing and export code works on.
import { N_HAND, N_POSE, SIDES } from "./landmarks";

export const FORMAT = "mocap-studio-take";
export const VERSION = 2;

export type Rotation = 0 | 90 | 180 | 270;
export type Quality = "lite" | "full" | "heavy";

export interface PoseResult {
  image: [number, number, number][]; // x, y normalised to the (rotated) frame; visibility
  world: [number, number, number][]; // metres, x right, y down, z away from the camera
}

export interface HandResult {
  image: [number, number][];
  world: [number, number, number][];
}

export interface TakeFrame {
  t: number; // seconds
  pose: PoseResult | null;
  hands: { left: HandResult | null; right: HandResult | null };
}

export interface TakeSource {
  kind?: "live" | "video" | "legacy";
  file?: string;
  fps?: number;
  fov?: number;
  width?: number;  // tracked frame size (after rotation)
  height?: number;
  quality?: Quality;
  rotate?: Rotation;
  hands?: boolean;
  stride?: number;
  camera?: string;
}

export interface TakeDocument {
  format: typeof FORMAT;
  version: number;
  id: string;
  name: string;
  created: string;
  duration: number;
  frame_count: number;
  source: TakeSource;
  frames: TakeFrame[];
}

export interface TakeArrays {
  n: number;
  t: Float64Array;          // (n) seconds
  poseWorld: Float64Array;  // (n, 33, 3)
  poseImage: Float64Array;  // (n, 33, 3) x, y, visibility
  handWorld: Float64Array;  // (n, 2, 21, 3) left then right hand, centred on the hand
  aspect: number;           // frame width / height
}

const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;

export function takeDocument(id: string, name: string, created: string, source: TakeSource,
                             frames: TakeFrame[]): TakeDocument {
  const duration = frames.length ? frames[frames.length - 1].t - frames[0].t : 0;
  return { format: FORMAT, version: VERSION, id, name, created, duration: round(duration, 3),
           frame_count: frames.length, source, frames };
}

export function arraysFromFrames(frames: TakeFrame[], aspect: number): TakeArrays {
  const n = frames.length;
  const t = new Float64Array(n);
  const poseWorld = new Float64Array(n * N_POSE * 3).fill(NaN);
  const poseImage = new Float64Array(n * N_POSE * 3).fill(NaN);
  const handWorld = new Float64Array(n * 2 * N_HAND * 3).fill(NaN);
  frames.forEach((f, i) => {
    t[i] = f.t;
    if (f.pose) {
      poseWorld.set(f.pose.world.flat(), i * N_POSE * 3);
      poseImage.set(f.pose.image.flat(), i * N_POSE * 3);
    }
    SIDES.forEach((side, k) => {
      const hand = f.hands?.[side];
      if (hand) handWorld.set(hand.world.flat(), (i * 2 + k) * N_HAND * 3);
    });
  });
  return { n, t, poseWorld, poseImage, handWorld, aspect };
}

export function arraysFromDocument(doc: TakeDocument): TakeArrays {
  if (doc.format !== FORMAT) throw new Error("not a Mocap Studio take");
  const width = doc.source?.width || 16, height = doc.source?.height || 9;
  return arraysFromFrames(doc.frames, width / height);
}
