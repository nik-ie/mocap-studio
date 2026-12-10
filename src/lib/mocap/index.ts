// Motion capture core: takes, clean-up, skeleton solving and export to standard formats. Pure
// functions with no browser dependencies, so they run (and are tested) anywhere.
import { UNITS, writeBvh, type Units } from "./bvh";
import { writeC3d } from "./c3d";
import { options as makeOptions, prepare, type Options } from "./process";
import { positions, solve } from "./skeleton";
import { arraysFromDocument, type TakeDocument } from "./take";

export type ExportFormat = "bvh" | "c3d" | "json";
export type ExportOptions = Partial<Options> & { units?: Units };

export const FORMATS: Record<ExportFormat, { mime: string; ext: string }> = {
  bvh: { mime: "application/octet-stream", ext: "bvh" },
  c3d: { mime: "application/octet-stream", ext: "c3d" },
  json: { mime: "application/json", ext: "json" },
};

/** The field of view is a property of the take unless overridden. */
function resolve(doc: TakeDocument, opts: ExportOptions) {
  return makeOptions({ ...opts, fov: opts.fov ?? doc.source?.fov });
}

/** The take in `format`: bvh (skeleton), c3d (markers) or json (the take as recorded). */
export function exportTake(doc: TakeDocument, format: ExportFormat, opts: ExportOptions = {}): Uint8Array | string {
  if (format === "json") return JSON.stringify(doc);
  const motion = prepare(arraysFromDocument(doc), resolve(doc, opts));
  if (format === "c3d") return writeC3d(motion);
  const units = opts.units ?? "cm";
  if (!(units in UNITS)) throw new Error(`units must be one of ${Object.keys(UNITS).join(", ")}`);
  return writeBvh(solve(motion), units);
}

export interface Preview {
  fps: number;
  joints: string[];
  parents: number[];
  frames: number[][]; // per frame, x y z per joint (Y-up metres)
}

/** The solved skeleton as joint positions per frame, exactly as BVH export would pose it. */
export function preview(doc: TakeDocument, opts: ExportOptions = {}): Preview {
  const o = resolve(doc, opts);
  const solved = solve(prepare(arraysFromDocument(doc), o));
  return {
    fps: o.fps,
    joints: solved.rig.joints.map(j => j.name),
    parents: solved.rig.joints.map(j => j.parent ?? -1),
    frames: positions(solved).map(frame => frame.flat()),
  };
}

export { UNITS, type Units } from "./bvh";
export { DEFAULT_OPTIONS, ROOT_MODES, type Options, type RootMode } from "./process";
export * from "./take";
