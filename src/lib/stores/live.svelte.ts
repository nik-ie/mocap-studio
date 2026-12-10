// Live capture in the browser: the camera (getUserMedia), MediaPipe tracking on each new camera
// frame, and recording. The camera runs while something needs it (the Capture page, the camera
// settings, or a recording in progress) and is released otherwise, so its light goes off.
import { HAND_EDGES, POSE_EDGES } from "$lib/mocap/landmarks";
import { solveRoot } from "$lib/mocap/process";
import type { TakeFrame, TakeSource } from "$lib/mocap/take";
import { drawRotated } from "$lib/media/video";
import { Tracker } from "$lib/tracking/tracker";
import type { LiveFrame, Settings, TrackerStatus } from "$lib/types";

const KEY = "mocap-studio:settings";
const MAX_RECORD_SECONDS = 30 * 60;
const DEFAULTS: Settings = { camera: "", rotate: 0, tracking: true, quality: "full", hands: true, min_confidence: 0.5, fov: 65 };

function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { ...DEFAULTS }; }
}

export interface CameraInfo {
  ok: boolean;
  error: string | null;
  width: number | null;  // as the camera delivers it, before rotation
  height: number | null;
  label: string | null;
}

function cameraError(err: unknown): string {
  const name = (err as DOMException)?.name;
  if (!window.isSecureContext) return "The camera needs a secure (https) page.";
  if (name === "NotAllowedError") return "Camera access was blocked. Allow it in the browser's site settings, then reload.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera found.";
  if (name === "NotReadableError") return "The camera is in use by another app.";
  return (err as Error)?.message ?? String(err);
}

class Live {
  settings = $state<Settings>(typeof localStorage === "undefined" ? { ...DEFAULTS } : loadSettings());
  camera = $state<CameraInfo>({ ok: false, error: null, width: null, height: null, label: null });
  devices = $state<{ id: string; label: string }[]>([]);
  status = $state<TrackerStatus>("off");
  fps = $state(0);
  /** Latest tracked frame. Raw state: replaced wholesale on every frame, never mutated. */
  frame = $state.raw<LiveFrame | null>(null);
  stream = $state.raw<MediaStream | null>(null);
  recording = $state<{ elapsed: number; frames: number } | null>(null);
  /** > 0 while a video import has the GPU. */
  paused = $state(0);
  readonly edges = { pose: POSE_EDGES, hand: HAND_EDGES };

  private users = 0;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private tracker: Tracker | null = null;
  private trackerKey = "";
  private loadingTracker: Promise<void> | null = null;
  private recorded: TakeFrame[] = [];
  private recordStart = 0;
  private recordMeta: TakeSource = {};
  private lastFrameAt = 0;
  private generation = 0;

  /** Keep the camera on until the returned function is called. */
  acquire(): () => void {
    this.users++;
    if (this.users === 1) this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users--;
      setTimeout(() => { if (this.users === 0 && !this.recording) this.stop(); }, 300);
    };
  }

  update(changes: Partial<Settings>) {
    const cameraChanged = changes.camera !== undefined && changes.camera !== this.settings.camera;
    Object.assign(this.settings, changes);
    try { localStorage.setItem(KEY, JSON.stringify(this.settings)); } catch {}
    if (cameraChanged && this.users > 0) { this.stop(); this.start(); }
  }

  async refreshDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.devices = all.filter(d => d.kind === "videoinput")
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
    } catch {}
  }

  private async start() {
    const gen = ++this.generation;
    this.status = "starting";
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(window.isSecureContext ? "This browser has no camera access." : "insecure");
      const id = this.settings.camera;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      if (gen !== this.generation) { stream.getTracks().forEach(t => t.stop()); return; }
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      this.video = video;
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      this.camera = { ok: true, error: null, width: video.videoWidth, height: video.videoHeight, label: track?.label ?? null };
      track?.addEventListener("ended", () => { this.camera = { ...this.camera, ok: false, error: "The camera was disconnected." }; });
      this.refreshDevices();
      this.loop(gen);
    } catch (err) {
      if (gen !== this.generation) return;
      this.camera = { ok: false, error: cameraError(err), width: null, height: null, label: null };
      this.status = "no-camera";
    }
  }

  private stop() {
    this.generation++;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.frame = null;
    this.fps = 0;
    this.camera = { ...this.camera, ok: false };
    this.status = "off";
  }

  private loop(gen: number) {
    const video = this.video!;
    const next = () => {
      if (gen !== this.generation) return;
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => { this.step(); next(); });
      else requestAnimationFrame(() => { this.step(); next(); });
    };
    next();
  }

  private ensureTracker(): Tracker | null {
    const s = this.settings;
    const key = `${s.quality}/${s.hands}/${s.min_confidence}`;
    if (this.tracker && this.trackerKey === key) return this.tracker;
    if (!this.loadingTracker) {
      this.status = "loading";
      this.loadingTracker = Tracker.create({ quality: s.quality, hands: s.hands, minConfidence: s.min_confidence })
        .then(t => { this.tracker?.close(); this.tracker = t; this.trackerKey = key; })
        .catch(err => { console.error(err); this.status = "error"; })
        .finally(() => (this.loadingTracker = null));
    }
    return null;
  }

  private step() {
    const video = this.video;
    if (!video || !video.videoWidth) return;
    if (this.paused) { this.status = "paused"; this.frame = null; return; }
    if (!this.settings.tracking) { this.status = "idle"; this.frame = null; return; }
    const tracker = this.ensureTracker();
    if (!tracker) return;

    const rotate = this.settings.rotate;
    let source: TexImageSource = video, w = video.videoWidth, h = video.videoHeight;
    if (rotate) {
      this.canvas ??= document.createElement("canvas");
      drawRotated(this.canvas, video, w, h, rotate);
      source = this.canvas;
      w = this.canvas.width; h = this.canvas.height;
    }
    const now = performance.now();
    let detection;
    try {
      detection = tracker.detect(source, w, h, now);
    } catch (err) {
      console.error(err);
      this.status = "error";
      return;
    }
    this.status = "tracking";
    const dt = (now - this.lastFrameAt) / 1000;
    this.lastFrameAt = now;
    if (dt > 0 && dt < 1) this.fps = this.fps ? 0.9 * this.fps + 0.1 / dt : 1 / dt;

    const { pose, hands } = detection;
    const root = pose ? solveRoot(pose.world.flat(), pose.image.flat(), w / h, this.settings.fov) : null;
    this.frame = { pose, hands, root: root && (root.map(x => Math.round(x * 1000) / 1000) as LiveFrame["root"]), aspect: w / h };

    if (this.recording) {
      const t = (now - this.recordStart) / 1000;
      // Past the length limit a take stops growing; it's still saved when stopped.
      if (t <= MAX_RECORD_SECONDS) {
        if (!this.recorded.length) Object.assign(this.recordMeta, { width: w, height: h });
        this.recorded.push({ t, pose, hands });
      }
      this.recording = { elapsed: Math.round(t * 100) / 100, frames: this.recorded.length };
    }
  }

  startRecording(): boolean {
    if (this.recording || !this.camera.ok) return false;
    const s = this.settings;
    this.recorded = [];
    this.recordStart = performance.now();
    this.recordMeta = { kind: "live", fov: s.fov, rotate: s.rotate, quality: s.quality, hands: s.hands, camera: this.camera.label ?? undefined };
    this.recording = { elapsed: 0, frames: 0 };
    this.users++; // keep the camera on while recording, whatever page is open
    return true;
  }

  stopRecording(): { frames: TakeFrame[]; source: TakeSource } | null {
    if (!this.recording) return null;
    const frames = this.recorded, source = this.recordMeta;
    this.recording = null;
    this.recorded = [];
    this.users--;
    if (this.users === 0) this.stop();
    if (frames.length) {
      source.fps = Math.round(((frames.length - 1) / Math.max(frames[frames.length - 1].t - frames[0].t, 1e-6)) * 100) / 100;
      // Times start at the first tracked frame.
      const t0 = frames[0].t;
      for (const f of frames) f.t = Math.round((f.t - t0) * 1e4) / 1e4;
    }
    return { frames, source };
  }
}

export const live = new Live();
