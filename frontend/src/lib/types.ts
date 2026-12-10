// Shapes of the data the Python server sends. Landmark coordinates follow MediaPipe: image
// coordinates are normalised to the (rotated) frame, world coordinates are metres with
// x right, y down, z away from the camera.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export type Quality = "lite" | "full" | "heavy";
export type Rotation = 0 | 90 | 180 | 270;

export interface Settings {
  camera: string;
  rotate: Rotation;
  tracking: boolean;
  quality: Quality;
  hands: boolean;
  min_confidence: number;
  fov: number;
}

export interface PoseResult {
  image: Vec3[]; // x, y, visibility
  world: Vec3[];
}

export interface HandResult {
  image: Vec2[];
  world: Vec3[];
}

export interface LiveFrame {
  pose: PoseResult | null;
  hands: { left: HandResult | null; right: HandResult | null };
  root: Vec3 | null; // camera-space position of the hips, metres
  aspect: number;
}

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface ImportJob {
  id: string;
  file: string;
  options: ImportOptions;
  kind: "import" | "retrack"; // retrack replaces take_id's motion
  state: JobState;
  progress: number;
  frames_done: number;
  frames_total: number;
  detected: number;
  fps: number;
  eta: number | null;
  take_id: string | null;
  error: string | null;
  created: number;
}

export interface ImportOptions {
  name?: string;
  quality: Quality;
  hands: boolean;
  fov: number;
  rotate: Rotation;
  stride: number;
}

/** A video uploaded for import, waiting to be checked and imported. */
export interface StagedUpload {
  id: string;
  file: string;
  size: number;
  info: { width: number; height: number; fps: number; frames: number; duration: number };
  created: number;
}

/** Which way up a video should be, judged from a handful of its frames. */
export interface RotationSuggestion {
  rotate: Rotation | null; // null: couldn't tell
  confident: boolean;
  scores: Record<string, number>; // per rotation: how upright the performer stands, 0..1
  found: Record<string, number>;  // per rotation: sampled frames with a body
  samples: number;
}

/** One still of a video, as tracking would see it. */
export interface StillLook {
  pose: Vec3[] | null; // image landmarks
  upright: number | null;
  width: number;
  height: number;
}

/** Where a video lives on the server: a staged upload or an imported take's kept video. */
export type VideoRef = { kind: "uploads" | "takes"; id: string };

export type TrackerStatus = "starting" | "loading" | "tracking" | "idle" | "no-camera" | "paused" | "error";

export interface Status {
  settings: Settings;
  camera: { source: string | null; ok: boolean; error: string | null; width: number | null; height: number | null };
  tracker: { status: TrackerStatus; fps: number };
  recording: { elapsed: number; frames: number } | null;
  jobs: ImportJob[];
  uploads: StagedUpload[];
  takes_version: number;
}

export interface TakeMeta {
  id: string;
  name: string;
  created: string;
  duration: number;
  frame_count: number;
  source: {
    kind?: "live" | "video" | "legacy";
    file?: string;
    fps?: number;
    fov?: number;
    width?: number;
    height?: number;
    quality?: Quality;
    rotate?: Rotation;
    hands?: boolean;
    stride?: number;
  };
  coverage: { body: number; left: number; right: number };
  video: string | null;
}

export interface Preview {
  fps: number;
  joints: string[];
  parents: number[];
  frames: number[][]; // per frame, x y z per joint (Y-up metres)
}

export type RootMode = "full" | "grounded" | "in_place";
export type Units = "cm" | "m" | "mm" | "in";
export type ExportFormat = "bvh" | "c3d" | "json";

export interface CleanupOptions {
  fps: number;
  smoothing: number;
  root_mode: RootMode;
  fov?: number;
}
