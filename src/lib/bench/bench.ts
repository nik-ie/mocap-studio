// Measures how Mocap Studio performs on the device it runs on, for the UX performance report:
// loading, per-frame tracking cost for every model and delegate, live tracking end to end, and
// the solver on a long take. Everything runs on real frames from the camera or a video file.
import { solveExport, solvePreview } from "$lib/mocap/client";
import { takeDocument, type TakeFrame } from "$lib/mocap/take";
import { drawRotated, VideoFile } from "$lib/media/video";
import { Tracker, type Delegate } from "$lib/tracking/tracker";
import type { Quality } from "$lib/types";

const WARMUP = 5; // detections left out of the statistics (shader compilation, first detection)

export const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

export interface Device {
  userAgent: string;
  gpu: string;
  cores: number | null;
  memoryGB: number | null; // Chrome only, rounded down by the browser
  screen: string;
}

export function device(): Device {
  let gpu = "unknown";
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    gpu = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "no WebGL2";
  } catch {}
  return {
    userAgent: navigator.userAgent, gpu, cores: navigator.hardwareConcurrency ?? null,
    memoryGB: (navigator as { deviceMemory?: number }).deviceMemory ?? null,
    screen: `${screen.width}×${screen.height} @${devicePixelRatio}x`,
  };
}

export interface Frames { bitmaps: ImageBitmap[]; width: number; height: number; source: string; fps: number }

/** `count` consecutive frames from a running camera. */
export async function cameraFrames(video: HTMLVideoElement, count: number): Promise<Frames> {
  const bitmaps: ImageBitmap[] = [];
  const times: number[] = [];
  await new Promise<void>(resolve => {
    const grab = async (_: number, meta: VideoFrameCallbackMetadata) => {
      times.push(meta.mediaTime);
      bitmaps.push(await createImageBitmap(video));
      if (bitmaps.length >= count) resolve();
      else video.requestVideoFrameCallback(grab);
    };
    video.requestVideoFrameCallback(grab);
  });
  const span = times[times.length - 1] - times[0];
  return { bitmaps, width: video.videoWidth, height: video.videoHeight, source: "camera",
           fps: span > 0 ? round((times.length - 1) / span) : 0 };
}

/** `count` consecutive frames from the middle of a video, scaled as an import would scale them. */
export async function videoFrames(blob: Blob, count: number): Promise<Frames> {
  const video = await VideoFile.open(blob);
  try {
    const fps = await video.frameRate();
    const start = Math.max(0, video.duration / 2 - count / fps / 2);
    const canvas = document.createElement("canvas");
    const bitmaps: ImageBitmap[] = [];
    for (let i = 0; i < count; i++) {
      await video.seek(start + (i + 0.5) / fps);
      drawRotated(canvas, video.el, video.width, video.height, 0);
      bitmaps.push(await createImageBitmap(canvas));
    }
    return { bitmaps, width: canvas.width, height: canvas.height, source: "video", fps };
  } finally {
    video.close();
  }
}

export interface ModelResult {
  quality: Quality;
  hands: boolean;
  delegate: Delegate; // the one used
  initMs: number;     // creating the landmarkers: model download (or cache) and compile; the first
                      // setup also compiles MediaPipe's WebAssembly runtime
  firstMs: number;    // the first detection, including GPU shader setup
  medianMs: number;   // per frame, after warm-up
  p95Ms: number;
  fps: number;        // 1000 / median: the most frames per second tracking alone allows
  bodyFound: number;  // share of frames with a body
}

/** Tracks the frames `passes` times over with one model setup, as live tracking would. */
export async function benchModel(frames: Frames, quality: Quality, hands: boolean, delegate: Delegate,
                                 passes = 2): Promise<{ result: ModelResult; detections: TakeFrame[] }> {
  const t0 = performance.now();
  const tracker = await Tracker.create({ quality, hands, delegate, mode: "video" });
  const initMs = performance.now() - t0;
  const times: number[] = [];
  const detections: TakeFrame[] = [];
  let ts = 0, found = 0;
  try {
    for (let p = 0; p < passes; p++) {
      for (const bmp of frames.bitmaps) {
        const t = performance.now();
        const d = tracker.detect(bmp, frames.width, frames.height, ts);
        times.push(performance.now() - t);
        if (d.pose) found++;
        if (p === 0) detections.push({ t: ts / 1000, pose: d.pose, hands: d.hands });
        ts += 1000 / (frames.fps || 30);
        await new Promise(r => setTimeout(r)); // let the page repaint between frames
      }
    }
  } finally {
    tracker.close();
  }
  const steady = times.slice(WARMUP);
  const median = quantile(steady, 0.5);
  return {
    result: {
      quality, hands, delegate: tracker.delegate, initMs: round(initMs), firstMs: round(times[0]),
      medianMs: round(median), p95Ms: round(quantile(steady, 0.95)), fps: round(1000 / median),
      bodyFound: round(found / times.length, 3),
    },
    detections,
  };
}

export interface LiveResult {
  quality: Quality;
  hands: boolean;
  seconds: number;
  width: number;
  height: number;
  cameraFps: number;   // frames the camera delivered
  trackedFps: number;  // frames tracked: the rate the 3D view and recordings get
  detectMedianMs: number;
  detectP95Ms: number;
  mainThreadShare: number; // share of wall time spent tracking on the main thread
  paintP95Ms: number;      // 95th-percentile gap between screen repaints while tracking
  longTasks: number | null; // main-thread tasks over 50 ms (Chromium only)
}

/** Live tracking end to end, as the Capture page runs it: one detection per new camera frame. */
export async function benchLive(video: HTMLVideoElement, quality: Quality, hands: boolean,
                                seconds = 10): Promise<LiveResult> {
  const tracker = await Tracker.create({ quality, hands, mode: "video" });
  const detect: number[] = [], paints: number[] = [];
  let longTasks: number | null = null;
  let observer: PerformanceObserver | null = null;
  if (PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    longTasks = 0;
    observer = new PerformanceObserver(list => (longTasks! += list.getEntries().length));
    observer.observe({ type: "longtask" });
  }
  let presented0 = -1, presented1 = 0, running = true;
  const start = performance.now();
  let lastPaint = start;
  const paint = (now: number) => {
    paints.push(now - lastPaint);
    lastPaint = now;
    if (running) requestAnimationFrame(paint);
  };
  requestAnimationFrame(paint);
  await new Promise<void>(resolve => {
    const onFrame = (now: number, meta: VideoFrameCallbackMetadata) => {
      if (presented0 < 0) presented0 = meta.presentedFrames;
      presented1 = meta.presentedFrames;
      const t = performance.now();
      tracker.detect(video, video.videoWidth, video.videoHeight, now);
      detect.push(performance.now() - t);
      if (performance.now() - start < seconds * 1000) video.requestVideoFrameCallback(onFrame);
      else resolve();
    };
    video.requestVideoFrameCallback(onFrame);
  });
  running = false;
  const elapsed = (performance.now() - start) / 1000;
  observer?.disconnect();
  tracker.close();
  const steady = detect.slice(WARMUP);
  return {
    quality, hands, seconds: round(elapsed), width: video.videoWidth, height: video.videoHeight,
    cameraFps: round((presented1 - presented0) / elapsed), trackedFps: round(detect.length / elapsed),
    detectMedianMs: round(quantile(steady, 0.5)), detectP95Ms: round(quantile(steady, 0.95)),
    mainThreadShare: round(detect.reduce((a, b) => a + b, 0) / (elapsed * 1000), 3),
    paintP95Ms: round(quantile(paints.slice(2), 0.95)), longTasks,
  };
}

export interface LoadResult {
  pageLoadMs: number | null;   // this page: navigation start to the load event
  assets: { file: string; kB: number; ms: number; cached: boolean }[]; // MediaPipe files, as fetched
}

export function loadResult(): LoadResult {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const seen = new Map<string, LoadResult["assets"][number]>();
  for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (!e.name.includes("/mediapipe/")) continue;
    const file = e.name.split("/").pop()!;
    if (seen.has(file)) continue;
    seen.set(file, {
      file, kB: round((e.encodedBodySize || e.transferSize) / 1024, 0), ms: round(e.duration, 0),
      cached: e.transferSize === 0 && e.encodedBodySize > 0,
    });
  }
  return { pageLoadMs: nav ? round(nav.loadEventEnd - nav.startTime, 0) : null, assets: [...seen.values()] };
}

export interface SolverResult { seconds: number; frames: number; previewMs: number; bvhMs: number; c3dMs: number; bvhKB: number; c3dKB: number }

/** The solver (in its worker) on a long take made by repeating real detections. */
export async function benchSolver(sample: TakeFrame[], width: number, height: number, seconds = 60, fps = 30): Promise<SolverResult> {
  const n = seconds * fps;
  const usable = sample.filter(f => f.pose);
  if (!usable.length) throw new Error("no body was found in the benchmark frames");
  const frames: TakeFrame[] = Array.from({ length: n }, (_, i) => ({ ...usable[i % usable.length], t: i / fps }));
  const doc = takeDocument(`bench-${Date.now()}`, "Benchmark", new Date().toISOString().slice(0, 19),
                           { kind: "live", fps, width, height, fov: 65 }, frames);
  const time = async <T>(f: () => Promise<T>): Promise<[T, number]> => {
    const t0 = performance.now();
    const r = await f();
    return [r, round(performance.now() - t0, 0)];
  };
  const [, previewMs] = await time(() => solvePreview(doc, {}));
  const [bvh, bvhMs] = await time(() => solveExport(doc, "bvh", {}));
  const [c3d, c3dMs] = await time(() => solveExport(doc, "c3d", {}));
  const size = (x: string | Uint8Array) => round((typeof x === "string" ? new Blob([x]).size : x.byteLength) / 1024, 0);
  return { seconds, frames: n, previewMs, bvhMs, c3dMs, bvhKB: size(bvh), c3dKB: size(c3d) };
}
