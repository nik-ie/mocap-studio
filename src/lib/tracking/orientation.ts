// Which way up a video is: judged from how upright the performer stands in a handful of frames.
import { P } from "$lib/mocap/landmarks";
import type { PoseResult, Rotation } from "$lib/mocap/take";
import { drawRotated, type VideoFile } from "$lib/media/video";
import type { Tracker } from "./tracker";

export const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const SAMPLES = 7;

/** How upright the torso stands in the image: 1 with shoulders straight above hips, 0 lying
 *  sideways, -1 upside down. Measured in pixels, so the frame's aspect doesn't skew it. */
export function uprightness(pose: PoseResult, width: number, height: number): number {
  const img = pose.image;
  const sx = (img[P.L_SHOULDER][0] + img[P.R_SHOULDER][0]) / 2, sy = (img[P.L_SHOULDER][1] + img[P.R_SHOULDER][1]) / 2;
  const hx = (img[P.L_HIP][0] + img[P.R_HIP][0]) / 2, hy = (img[P.L_HIP][1] + img[P.R_HIP][1]) / 2;
  const ux = (sx - hx) * width, uy = (sy - hy) * height;
  const n = Math.hypot(ux, uy);
  return n > 1e-6 ? -uy / n : 0;
}

export interface RotationSuggestion {
  rotate: Rotation | null; // null: couldn't tell
  confident: boolean;
  scores: Record<Rotation, number>; // per rotation: how upright the performer stands, 0..1
}

/** Each rotation scores the average uprightness of the body found in it (0 for frames with no
 *  body); the best wins if it's clearly upright. `tracker` must be in image mode. */
export async function suggestRotation(video: VideoFile, tracker: Tracker): Promise<RotationSuggestion> {
  const times = video.duration ? Array.from({ length: SAMPLES }, (_, i) => (video.duration * (i + 0.5)) / SAMPLES) : [0];
  const canvas = document.createElement("canvas");
  const totals: Record<number, number> = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (const t of times) {
    await video.seek(t);
    for (const r of ROTATIONS) {
      drawRotated(canvas, video.el, video.width, video.height, r, 640);
      const { pose } = tracker.detect(canvas, canvas.width, canvas.height);
      if (pose) totals[r] += Math.max(uprightness(pose, canvas.width, canvas.height), 0);
    }
  }
  const scores = Object.fromEntries(ROTATIONS.map(r => [r, Math.round((totals[r] / times.length) * 1000) / 1000])) as Record<Rotation, number>;
  const best = ROTATIONS.reduce((a, b) => (scores[b] > scores[a] ? b : a), 0 as Rotation);
  const runnerUp = Math.max(...ROTATIONS.filter(r => r !== best).map(r => scores[r]));
  return {
    rotate: scores[best] >= 0.3 ? best : null,
    confident: scores[best] >= 0.5 && scores[best] - runnerUp >= 0.2,
    scores,
  };
}
