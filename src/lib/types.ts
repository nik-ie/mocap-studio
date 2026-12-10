// Shapes shared across the app. Landmark coordinates follow MediaPipe: image coordinates are
// normalised to the (rotated) frame, world coordinates are metres with x right, y down, z away
// from the camera.
import type { HandResult, PoseResult, Quality, Rotation, TakeSource } from "$lib/mocap/take";

export type { ExportFormat, Preview, RootMode, Units } from "$lib/mocap";
export type { HandResult, PoseResult, Quality, Rotation, TakeDocument, TakeFrame, TakeSource } from "$lib/mocap/take";

export type Vec3 = [number, number, number];

/** Live capture settings, kept in this browser. */
export interface Settings {
  camera: string;          // deviceId; "" for the browser's default camera
  rotate: Rotation;
  tracking: boolean;
  quality: Quality;
  hands: boolean;
  min_confidence: number;
  fov: number;
}

export interface LiveFrame {
  pose: PoseResult | null;
  hands: { left: HandResult | null; right: HandResult | null };
  root: Vec3 | null; // camera-space position of the hips, metres
  aspect: number;
}

export type TrackerStatus = "off" | "starting" | "loading" | "tracking" | "idle" | "no-camera" | "paused" | "error";

/** A take's summary, as the library lists it. */
export interface TakeMeta {
  id: string;
  name: string;
  created: string;
  duration: number;
  frame_count: number;
  source: TakeSource;
  coverage: { body: number; left: number; right: number };
  video: boolean;
}

export interface CleanupOptions {
  fps: number;
  smoothing: number;
  root_mode: import("$lib/mocap").RootMode;
  fov?: number;
}

export interface ImportOptions {
  name?: string;
  quality: Quality;
  hands: boolean;
  fov: number;
  rotate: Rotation;
  stride: number;
}
