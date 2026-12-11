// Body and hand landmark tracking in the browser with MediaPipe Tasks (WebAssembly, on the GPU
// where available), shared by live capture, video import and the still checks before import.
//
// Each frame gives at most one performer: the pose (33 landmarks) and their left and right hands
// (21 landmarks each). Hands are matched to the body's wrists, which is more reliable than
// MediaPipe's handedness label; the label (which assumes a mirrored selfie image, so is swapped
// here) is only used when there's no body to match against.
import { FilesetResolver, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import { base } from "$app/paths";
import { P } from "$lib/mocap/landmarks";
import type { HandResult, PoseResult, Quality } from "$lib/mocap/take";

const WRIST_MATCH = 0.12; // max image distance (frame widths) between a hand and the body's wrist
const ASSETS = `${base}/mediapipe`;

export type Hands = { left: HandResult | null; right: HandResult | null };
export interface Detection { pose: PoseResult | null; hands: Hands }
interface Candidate extends HandResult { label: string }

type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
let fileset: Promise<Fileset> | null = null;

/** MediaPipe's WebAssembly runtime, downloaded once. Each landmarker would otherwise fetch its own
 *  copy (15 MB), so the binary is fetched here and handed to them as a local blob URL. */
const vision = () => (fileset ??= (async () => {
  const fs = await FilesetResolver.forVisionTasks(`${ASSETS}/wasm`);
  const res = await fetch(fs.wasmBinaryPath);
  if (!res.ok) throw new Error(`Couldn't load the tracking runtime (${res.status})`);
  const binary = new Blob([await res.arrayBuffer()], { type: "application/wasm" });
  return { ...fs, wasmBinaryPath: URL.createObjectURL(binary) };
})().catch(err => { fileset = null; throw err; }));

export type Delegate = "GPU" | "CPU";

/** The GPU where WebGL allows it, else the CPU (slower, but works everywhere); or the one asked for. */
async function withDelegate<T>(make: (delegate: Delegate) => Promise<T>, only?: Delegate): Promise<[T, Delegate]> {
  if (only) return [await make(only), only];
  try {
    return [await make("GPU"), "GPU"];
  } catch (err) {
    console.warn("MediaPipe GPU delegate unavailable, using the CPU", err);
    return [await make("CPU"), "CPU"];
  }
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;

export function assignHands(pose: PoseResult | null, hands: Candidate[], aspect: number): Hands {
  const out: Hands = { left: null, right: null };
  const strip = (h: Candidate): HandResult => ({ image: h.image, world: h.world });
  if (pose) {
    const wrists = { left: pose.image[P.L_WRIST], right: pose.image[P.R_WRIST] };
    const pairs: [number, number, "left" | "right"][] = [];
    hands.forEach((hand, i) => {
      const [hx, hy] = hand.image[0];
      for (const side of ["left", "right"] as const) {
        const [wx, wy] = wrists[side];
        const d = Math.hypot(hx - wx, (hy - wy) / aspect);
        if (d < WRIST_MATCH) pairs.push([d, i, side]);
      }
    });
    const used = new Set<number>();
    for (const [, i, side] of pairs.sort((a, b) => a[0] - b[0])) {
      if (used.has(i) || out[side]) continue;
      out[side] = strip(hands[i]);
      used.add(i);
    }
    return out;
  }
  for (const hand of hands) {
    const side = hand.label === "Left" ? "right" : "left";
    out[side] ??= strip(hand);
  }
  return out;
}

export interface TrackerOptions {
  quality: Quality;
  hands: boolean;
  minConfidence?: number;
  /** "video" for a sequence of frames with rising timestamps; "image" for unrelated stills. */
  mode?: "video" | "image";
  /** Force a delegate (for benchmarking); by default the GPU, falling back to the CPU. */
  delegate?: Delegate;
}

export class Tracker {
  private lastTs = -1;
  private constructor(readonly options: TrackerOptions, readonly delegate: Delegate, private pose: PoseLandmarker,
                      private hand: HandLandmarker | null) {}

  static async create(options: TrackerOptions): Promise<Tracker> {
    const fs = await vision();
    const runningMode = options.mode === "image" ? "IMAGE" : "VIDEO";
    const c = options.minConfidence ?? 0.5;
    const [[pose, delegate], hand] = await Promise.all([
      withDelegate(delegate => PoseLandmarker.createFromOptions(fs, {
        baseOptions: { modelAssetPath: `${ASSETS}/models/pose_landmarker_${options.quality}.task`, delegate },
        runningMode, numPoses: 1,
        minPoseDetectionConfidence: c, minPosePresenceConfidence: c, minTrackingConfidence: c,
      }), options.delegate),
      options.hands ? withDelegate(delegate => HandLandmarker.createFromOptions(fs, {
        baseOptions: { modelAssetPath: `${ASSETS}/models/hand_landmarker.task`, delegate },
        runningMode, numHands: 2,
        minHandDetectionConfidence: c, minHandPresenceConfidence: c, minTrackingConfidence: c,
      }), options.delegate).then(([h]) => h) : Promise.resolve(null),
    ]);
    return new Tracker(options, delegate, pose, hand);
  }

  /** Tracks one frame. `timestampMs` is needed in video mode and must keep rising. */
  detect(source: TexImageSource, width: number, height: number, timestampMs = 0): Detection {
    let res, handRes;
    if (this.options.mode === "image") {
      res = this.pose.detect(source);
      handRes = this.hand?.detect(source);
    } else {
      const ts = Math.max(Math.round(timestampMs), this.lastTs + 1); // strictly increasing
      this.lastTs = ts;
      res = this.pose.detectForVideo(source, ts);
      handRes = this.hand?.detectForVideo(source, ts);
    }
    const pose: PoseResult | null = res.landmarks.length ? {
      image: res.landmarks[0].map(l => [r4(l.x), r4(l.y), r3(l.visibility ?? 0)]),
      world: res.worldLandmarks[0].map(l => [r4(l.x), r4(l.y), r4(l.z)]),
    } : null;
    const candidates: Candidate[] = (handRes?.landmarks ?? []).map((lms, i) => ({
      label: handRes!.handedness[i]?.[0]?.categoryName ?? "",
      image: lms.map(l => [r4(l.x), r4(l.y)] as [number, number]),
      world: handRes!.worldLandmarks[i].map(l => [r4(l.x), r4(l.y), r4(l.z)] as [number, number, number]),
    }));
    return { pose, hands: assignHands(pose, candidates, width / height) };
  }

  close() {
    this.pose.close();
    this.hand?.close();
  }
}
