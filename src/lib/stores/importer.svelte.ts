// Video import, in the browser: videos are opened first (staged) so they can be checked, then
// tracked frame by frame in a queue of jobs. Re-tracking an imported take runs the same job on
// its kept video and replaces its motion in place.
//
// A video is tracked by seeking to every frame in turn, so nothing has to keep up with real
// time: the most accurate (Heavy) pose model is the default. Jobs run one at a time, and live
// tracking pauses meanwhile so the import gets the GPU.
import type { Quality, Rotation, TakeFrame, TakeSource } from "$lib/mocap/take";
import { drawRotated, VideoFile } from "$lib/media/video";
import { suggestRotation, type RotationSuggestion } from "$lib/tracking/orientation";
import { stillTracker } from "$lib/tracking/inspector";
import { Tracker } from "$lib/tracking/tracker";
import type { ImportOptions } from "$lib/types";
import { library } from "./library.svelte";
import { live } from "./live.svelte";

export interface VideoInfo { width: number; height: number; fps: number; frames: number; duration: number }

/** A video opened for import but not imported yet. */
export interface Upload {
  id: string;
  file: File;
  info: VideoInfo;
  created: number;
}

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Job {
  id: string;
  file: string;
  kind: "import" | "retrack";
  options: ImportOptions;
  state: JobState;
  progress: number;
  frames_done: number;
  frames_total: number;
  detected: number;
  fps: number;   // processing speed
  eta: number | null;
  take_id: string | null;
  error: string | null;
}

/** What a re-track inherits from the take unless told otherwise. */
const TRACKING_OPTIONS = ["quality", "hands", "rotate", "stride", "fov"] as const;
const uid = () => Math.random().toString(16).slice(2, 10);

export async function videoInfo(blob: Blob): Promise<VideoInfo> {
  const video = await VideoFile.open(blob);
  try {
    const fps = await video.frameRate();
    return { width: video.width, height: video.height, fps, duration: video.duration, frames: Math.max(1, Math.floor(video.duration * fps)) };
  } finally {
    video.close();
  }
}

class Importer {
  uploads = $state<Upload[]>([]);
  jobs = $state<Job[]>([]);
  private files = new Map<string, Blob>(); // job id → the video it tracks
  private suggestions = new Map<string, Promise<RotationSuggestion>>();
  private running = false;

  get active() {
    return this.jobs.filter(j => j.state === "queued" || j.state === "running");
  }

  async stage(file: File): Promise<Upload> {
    let info: VideoInfo;
    try {
      info = await videoInfo(file);
    } catch (err) {
      throw new Error(`Couldn't open ${file.name}: ${(err as Error).message}`);
    }
    const upload: Upload = { id: uid(), file, info, created: Date.now() };
    this.uploads.push(upload);
    return upload;
  }

  discard(id: string) {
    this.uploads = this.uploads.filter(u => u.id !== id);
    this.suggestions.delete(id);
  }

  /** Which way up a staged upload (or a take's video, keyed by take id) seems to be. */
  suggest(key: string, blob: Blob): Promise<RotationSuggestion> {
    if (!this.suggestions.has(key)) {
      const work = (async () => {
        const [video, tracker] = await Promise.all([VideoFile.open(blob), stillTracker()]);
        try { return await suggestRotation(video, tracker); } finally { video.close(); }
      })();
      work.catch(() => this.suggestions.delete(key));
      this.suggestions.set(key, work);
    }
    return this.suggestions.get(key)!;
  }

  submit(uploadId: string, options: ImportOptions): Job {
    const upload = this.uploads.find(u => u.id === uploadId);
    if (!upload) throw new Error("That video is no longer waiting to be imported");
    this.discard(uploadId);
    const job = this.queue({ file: upload.file.name, kind: "import", options, take_id: null, frames_total: upload.info.frames });
    this.files.set(job.id, upload.file);
    this.work();
    return job;
  }

  async retrack(takeId: string, changes: Partial<ImportOptions>): Promise<Job> {
    const meta = await library.meta(takeId);
    const video = await library.video(takeId);
    if (!video) throw new Error("This take has no video to track again");
    if (this.active.some(j => j.take_id === takeId)) throw new Error("This take is already being tracked again");
    const s = meta.source;
    const options = { quality: "heavy", hands: true, fov: 65, rotate: 0, stride: 1 } as ImportOptions;
    for (const k of TRACKING_OPTIONS) if (s[k] !== undefined) (options as any)[k] = s[k];
    for (const k of TRACKING_OPTIONS) if (changes[k] !== undefined) (options as any)[k] = changes[k];
    const job = this.queue({ file: s.file ?? meta.name, kind: "retrack", options, take_id: takeId, frames_total: 0 });
    this.files.set(job.id, video);
    this.work();
    return job;
  }

  cancel(id: string) {
    const job = this.jobs.find(j => j.id === id);
    if (job && (job.state === "queued" || job.state === "running")) job.state = "cancelled";
  }

  dismiss(id: string) {
    this.jobs = this.jobs.filter(j => j.id !== id);
  }

  private queue(fields: Pick<Job, "file" | "kind" | "options" | "take_id" | "frames_total">): Job {
    this.jobs.push({ id: uid(), state: "queued", progress: 0, frames_done: 0, detected: 0, fps: 0, eta: null, error: null, ...fields });
    return this.jobs[this.jobs.length - 1]; // the reactive proxy, so later changes show
  }

  private async work() {
    if (this.running) return;
    this.running = true;
    try {
      let job: Job | undefined;
      while ((job = this.jobs.find(j => j.state === "queued"))) {
        const blob = this.files.get(job.id)!;
        live.paused++;
        try {
          await this.run(job, blob);
        } catch (err) {
          console.error(err);
          job.state = "failed";
          job.error = (err as Error).message;
        } finally {
          live.paused--;
          this.files.delete(job.id);
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async run(job: Job, blob: Blob) {
    const opts = job.options;
    job.state = "running";
    const video = await VideoFile.open(blob);
    let tracker: Tracker | null = null;
    try {
      const fps = await video.frameRate();
      const total = Math.max(1, Math.floor(video.duration * fps));
      const stride = Math.max(1, Math.floor(opts.stride || 1));
      const rotate = (opts.rotate ?? 0) as Rotation;
      job.frames_total = total;
      tracker = await Tracker.create({ quality: opts.quality as Quality, hands: opts.hands, mode: "video" });
      const canvas = document.createElement("canvas");
      const frames: TakeFrame[] = [];
      const started = performance.now();
      let lastPush = 0;
      for (let i = 0; i < total && job.state === "running"; i += stride) {
        // Seek to the middle of the frame, so rounding can't land on its neighbour.
        await video.seek((i + 0.5) / fps);
        drawRotated(canvas, video.el, video.width, video.height, rotate);
        const t = i / fps;
        const { pose, hands } = tracker.detect(canvas, canvas.width, canvas.height, t * 1000);
        frames.push({ t: Math.round(t * 1e4) / 1e4, pose, hands });
        if (pose) job.detected++;
        const now = performance.now();
        if (now - lastPush > 250 || i + stride >= total) {
          job.frames_done = Math.min(i + 1, total);
          job.fps = Math.round(((job.frames_done) / ((now - started) / 1000)) * 10) / 10;
          job.progress = Math.min(job.frames_done / total, 0.999);
          job.eta = Math.round(((total - job.frames_done) / Math.max(job.fps, 1e-3)) * 10) / 10;
          lastPush = now;
        }
      }
      if ((job.state as JobState) === "cancelled") return;
      job.frames_done = total;
      if (!frames.length || job.detected === 0)
        throw new Error("No one was found in this video" + (job.kind === "retrack" || rotate ? ": is the rotation right?" : ""));
      const side = rotate === 90 || rotate === 270;
      const scale = Math.min(1, 1280 / video.width);
      const source: TakeSource = {
        kind: "video", file: job.file,
        width: Math.round((side ? video.height : video.width) * scale), height: Math.round((side ? video.width : video.height) * scale),
        fps: Math.round((fps / stride) * 1000) / 1000, fov: opts.fov, rotate, quality: opts.quality, hands: opts.hands, stride,
      };
      if (job.kind === "retrack") {
        await library.replaceMotion(job.take_id!, frames, source);
      } else {
        const name = opts.name || job.file.replace(/\.[^.]+$/, "");
        job.take_id = (await library.add(frames, source, name, blob)).id;
      }
      job.state = "done";
      job.progress = 1;
      job.eta = 0;
    } finally {
      tracker?.close();
      video.close();
    }
  }
}

export const importer = new Importer();
