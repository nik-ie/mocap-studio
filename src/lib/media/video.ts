// Reading video files in the browser: metadata, seeking to exact moments, and drawing frames
// rotated and scaled for tracking or preview.
import type { Rotation } from "$lib/mocap/take";

export const MAX_WIDTH = 1280; // frames are scaled down to this before tracking; the models work at 256 px

/** Draws `source` (w×h) turned clockwise by `rotate` into `canvas`, scaled so the unrotated
 *  width is at most `maxWidth`. Resizes the canvas to fit. */
export function drawRotated(canvas: HTMLCanvasElement | OffscreenCanvas, source: CanvasImageSource, w: number, h: number,
                            rotate: Rotation, maxWidth = MAX_WIDTH) {
  const s = Math.min(1, maxWidth / w);
  const sw = Math.round(w * s), sh = Math.round(h * s);
  const side = rotate === 90 || rotate === 270;
  const cw = side ? sh : sw, ch = side ? sw : sh;
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.save();
  ctx.translate(cw / 2, ch / 2);
  ctx.rotate((rotate * Math.PI) / 180);
  ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
}

const COMMON_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 100, 119.88, 120, 240];

/** A video file opened in a detached <video> element. */
export class VideoFile {
  private constructor(readonly el: HTMLVideoElement, private url: string) {}

  get width() { return this.el.videoWidth; }
  get height() { return this.el.videoHeight; }
  get duration() { return Number.isFinite(this.el.duration) ? this.el.duration : 0; }

  static open(blob: Blob): Promise<VideoFile> {
    const url = URL.createObjectURL(blob);
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    return new Promise((resolve, reject) => {
      el.onloadeddata = () => resolve(new VideoFile(el, url));
      el.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("This browser can't play this video's format. Try an H.264 MP4 or a WebM."));
      };
      el.src = url;
    });
  }

  /** Seeks to `t` seconds and resolves once that frame can be drawn. */
  seek(t: number): Promise<void> {
    const el = this.el;
    const target = Math.min(Math.max(t, 0), Math.max(this.duration - 1e-3, 0));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The video stopped responding while seeking")), 10_000);
      const done = () => { clearTimeout(timer); el.removeEventListener("seeked", done); resolve(); };
      el.addEventListener("seeked", done);
      el.currentTime = target;
    });
  }

  /** The video's frame rate, measured by playing a moment of it (browsers don't report it). */
  async frameRate(): Promise<number> {
    const el = this.el;
    if (!("requestVideoFrameCallback" in el)) return 30;
    const times: number[] = [];
    await this.seek(Math.min(0.5, this.duration / 4));
    await new Promise<void>(resolve => {
      const stop = setTimeout(resolve, 1500);
      const onFrame = (_: number, meta: VideoFrameCallbackMetadata) => {
        times.push(meta.mediaTime);
        if (times.length >= 16) { clearTimeout(stop); resolve(); }
        else el.requestVideoFrameCallback(onFrame);
      };
      el.requestVideoFrameCallback(onFrame);
      el.play().catch(() => { clearTimeout(stop); resolve(); });
    });
    el.pause();
    const deltas = times.slice(1).map((t, i) => t - times[i]).filter(d => d > 1e-4).sort((a, b) => a - b);
    if (deltas.length < 3) return 30;
    // The smallest steady step: playback may skip frames, but never shows them faster than the rate.
    const step = deltas[Math.floor(deltas.length * 0.25)];
    const fps = 1 / step;
    const near = COMMON_RATES.find(r => Math.abs(r - fps) / r < 0.03);
    return near ?? Math.round(fps * 100) / 100;
  }

  close() {
    this.el.removeAttribute("src");
    this.el.load();
    URL.revokeObjectURL(this.url);
  }
}
