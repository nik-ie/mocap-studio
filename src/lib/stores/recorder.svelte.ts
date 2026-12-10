// Recording control: an optional countdown (with beeps and controller rumble, so you can get
// into position across the room), then recording until stopped or the auto-stop time is reached.
// The camera stays on while recording, so you can move between pages without losing the take.
import { gamepad } from "$lib/gamepad/gamepad.svelte";
import type { TakeMeta } from "$lib/types";
import { library } from "./library.svelte";
import { live } from "./live.svelte";
import { prefs } from "./prefs.svelte";
import { toast } from "./toasts.svelte";

let audio: AudioContext | null = null;

function beep(freq: number, ms: number) {
  if (!prefs.sounds) return;
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + ms / 1000 + 0.02);
  } catch {}
}

function rumble(strong: number, ms: number) {
  if (prefs.haptics) gamepad.rumble(strong, strong, ms);
}

class Recorder {
  /** Seconds left in the countdown, or null when not counting down. */
  countdown = $state<number | null>(null);
  busy = $state(false);
  lastTake = $state<TakeMeta | null>(null);
  private timer: ReturnType<typeof setInterval> | null = null;
  private autoStop: ReturnType<typeof setTimeout> | null = null;

  get recording() {
    return live.recording !== null;
  }

  get armed() {
    return this.countdown !== null || this.recording;
  }

  toggle() {
    if (this.countdown !== null) this.cancelCountdown();
    else if (this.recording) this.stop();
    else this.start();
  }

  start() {
    if (this.busy || this.armed) return;
    if (!live.camera.ok) {
      toast("error", "No camera", live.camera.error ?? "Choose a camera in Settings, or import a video instead.");
      return;
    }
    const seconds = prefs.countdown;
    if (seconds <= 0) return void this.begin();
    this.countdown = seconds;
    beep(660, 120);
    rumble(0.3, 80);
    this.timer = setInterval(() => {
      if (this.countdown === null) return;
      this.countdown -= 1;
      if (this.countdown <= 0) {
        this.clearTimer();
        this.countdown = null;
        this.begin();
      } else {
        beep(660, 120);
        rumble(0.3, 80);
      }
    }, 1000);
  }

  cancelCountdown() {
    this.clearTimer();
    this.countdown = null;
    toast("info", "Countdown cancelled");
  }

  private clearTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async begin() {
    if (!live.startRecording()) {
      toast("error", "Couldn't start recording", live.camera.error ?? "The camera isn't running.");
      return;
    }
    beep(1040, 350);
    rumble(1, 250);
    if (prefs.autoStop > 0) this.autoStop = setTimeout(() => this.stop(), prefs.autoStop * 1000);
  }

  async stop(discard = false) {
    if (this.autoStop) clearTimeout(this.autoStop);
    this.autoStop = null;
    this.busy = true;
    try {
      const result = live.stopRecording();
      const take = result && !discard && result.frames.length ? await library.add(result.frames, result.source) : null;
      beep(520, 200);
      rumble(0.8, 120);
      setTimeout(() => rumble(0.8, 120), 200);
      if (take) {
        this.lastTake = take;
        if (take.coverage.body < 0.5) {
          toast("error", `${take.name} saved — body seen in ${Math.round(take.coverage.body * 100)}% of frames`,
                "Step back so your whole body is in view.");
        } else {
          toast("record", `${take.name} saved`, `${take.duration.toFixed(1)} s · ${take.frame_count} frames`);
        }
      } else if (discard) {
        toast("info", "Take discarded");
      }
    } catch (err) {
      toast("error", "Couldn't stop recording", (err as Error).message);
    } finally {
      this.busy = false;
    }
  }
}

export const recorder = new Recorder();
