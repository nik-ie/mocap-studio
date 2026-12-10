// Per-browser preferences, kept in localStorage. Settings that affect tracking itself live on
// the server (see live.update); these only change how this page looks and behaves.
import type { CleanupOptions, Units } from "$lib/types";
import type { ThemeChoice } from "./theme.svelte";

export type Layout = "split" | "camera" | "3d";

export interface Prefs {
  theme: ThemeChoice;       // light, dark, or follow the system
  layout: Layout;
  mirror: boolean;          // show the camera and 3D view like a mirror
  overlay: boolean;         // draw the tracked skeleton over the camera
  countdown: number;        // seconds before recording starts
  autoStop: number;         // stop recording after this many seconds; 0 = never
  sounds: boolean;          // countdown beeps
  haptics: boolean;         // controller rumble on record start/stop
  hints: boolean;           // controller button hints along the bottom
  cleanup: CleanupOptions;  // default clean-up for previews and exports
  units: Units;
}

const DEFAULTS: Prefs = {
  theme: "system",
  layout: "split",
  mirror: true,
  overlay: true,
  countdown: 3,
  autoStop: 0,
  sounds: true,
  haptics: true,
  hints: true,
  cleanup: { fps: 30, smoothing: 0.04, root_mode: "grounded" },
  units: "cm",
};

const KEY = "mocap-studio:prefs";

function load(): Prefs {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...stored, cleanup: { ...DEFAULTS.cleanup, ...stored.cleanup } };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const prefs: Prefs = $state(typeof localStorage === "undefined" ? structuredClone(DEFAULTS) : load());

$effect.root(() => {
  $effect(() => {
    const snapshot = JSON.stringify(prefs);
    try { localStorage.setItem(KEY, snapshot); } catch {}
  });
});

export function resetPrefs() {
  Object.assign(prefs, structuredClone(DEFAULTS));
}
