// Biovision Hierarchy (BVH) writer.
//
// BVH is the de facto interchange format for skeletal motion: Blender (File › Import › Motion
// Capture), MotionBuilder, Maya, Houdini, Cascadeur, iClone and most retargeting tools read it.
// A HIERARCHY section gives each joint's rest offset from its parent; MOTION gives, per frame,
// the root position and every joint's rotation as Euler angles in the channel order listed.
//
// We use the common Y-up convention with the character facing +Z, and ZXY rotation channels
// (R = Rz · Rx · Ry), as in the CMU and Mixamo-derived libraries.
import { eulerZXY, type Vec3 } from "./linalg";
import type { Solved } from "./skeleton";

export const UNITS = { cm: 100, m: 1, mm: 1000, in: 1 / 0.0254 } as const;
export type Units = keyof typeof UNITS;

/** Removes ±360° jumps between frames, like numpy's unwrap (in degrees). */
function unwrap(series: number[]): number[] {
  const out = [series[0]];
  let correction = 0;
  for (let i = 1; i < series.length; i++) {
    const d = series[i] - series[i - 1];
    let dd = ((d + 180) % 360 + 360) % 360 - 180;
    if (dd === -180 && d > 0) dd = 180;
    if (Math.abs(d) >= 180) correction += dd - d;
    out.push(series[i] + correction);
  }
  return out;
}

export function writeBvh(solved: Solved, units: Units = "cm"): string {
  const s = UNITS[units];
  const { joints } = solved.rig;
  const children: number[][] = joints.map(() => []);
  joints.forEach((j, i) => { if (j.parent !== null) children[j.parent].push(i); });
  const fmt = (v: Vec3) => v.map(x => (x * s).toFixed(4)).join(" ");
  const lines: string[] = ["HIERARCHY"];

  const joint = (i: number, depth: number) => {
    const j = joints[i];
    const pad = "\t".repeat(depth);
    if (j.parent === null) {
      lines.push(`${pad}ROOT ${j.name}`, `${pad}{`, `${pad}\tOFFSET 0.0000 0.0000 0.0000`,
        `${pad}\tCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation`);
    } else {
      lines.push(`${pad}JOINT ${j.name}`, `${pad}{`, `${pad}\tOFFSET ${fmt(j.offset)}`,
        `${pad}\tCHANNELS 3 Zrotation Xrotation Yrotation`);
    }
    for (const c of children[i]) joint(c, depth + 1);
    if (!children[i].length)
      lines.push(`${pad}\tEnd Site`, `${pad}\t{`, `${pad}\t\tOFFSET ${fmt(j.end ?? [0, 0.05, 0])}`, `${pad}\t}`);
    lines.push(`${pad}}`);
  };
  joint(0, 0);

  // MOTION channels follow the order joints appear in HIERARCHY (depth-first).
  const order: number[] = [];
  const walk = (i: number) => { order.push(i); children[i].forEach(walk); };
  walk(0);

  const n = solved.root.length;
  // Per channel over time, unwrapped so there are no ±180° flips between frames.
  const channels = order.flatMap(j => [0, 1, 2].map(c => unwrap(solved.local.map(frame => eulerZXY(frame[j])[c]))));
  lines.push("MOTION", `Frames: ${n}`, `Frame Time: ${(1 / solved.fps).toFixed(6)}`);
  for (let f = 0; f < n; f++) {
    const row = solved.root[f].map(x => (x * s).toFixed(4));
    for (const ch of channels) row.push(ch[f].toFixed(4));
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
