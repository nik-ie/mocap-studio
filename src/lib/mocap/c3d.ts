// C3D writer: 3D marker trajectories in the biomechanics/optical-mocap standard (c3d.org).
//
// C3D is what Vicon, Qualisys, OptiTrack and Motion Analysis systems record, and what Mokka,
// Visual3D, OpenSim, MATLAB/Python toolkits (ezc3d, c3d) and MotionBuilder's optical tools read.
// It stores points rather than a skeleton, so it carries every tracked landmark exactly, for
// analysis or to solve onto a rig elsewhere.
//
// Layout: a 512-byte header block, parameter blocks (groups like POINT and ANALOG holding typed
// parameters), then frames of float32 (x, y, z, residual) per point; a residual of -1 marks a
// point that wasn't seen. Coordinates are written Z-up in millimetres, the usual lab convention.
import { HAND_NAMES, N_HAND, N_POSE, P, POSE_NAMES } from "./landmarks";
import type { Motion } from "./process";

const BLOCK = 512;

/** Names, world positions (n, m, 3; metres, Y-up) and validity (n, m) of every marker. Hand
 *  landmarks are placed in the world by putting the hand's wrist on the body's wrist. */
export function markerTracks(motion: Motion) {
  const names = [...POSE_NAMES, ...HAND_NAMES.map(n => `left_hand_${n}`), ...HAND_NAMES.map(n => `right_hand_${n}`)];
  const m = names.length, n = motion.n;
  const xyz = new Float64Array(n * m * 3);
  const valid = new Uint8Array(n * m);
  for (let f = 0; f < n; f++) {
    xyz.set(motion.pose.subarray(f * N_POSE * 3, (f + 1) * N_POSE * 3), f * m * 3);
    valid.fill(motion.poseValid[f], f * m, f * m + N_POSE);
    [P.L_WRIST, P.R_WRIST].forEach((wrist, k) => {
      const base = (f * 2 + k) * N_HAND * 3, out = f * m + N_POSE + k * N_HAND;
      for (let j = 0; j < N_HAND; j++)
        for (let c = 0; c < 3; c++)
          xyz[out * 3 + 3 * j + c] = motion.hands[base + 3 * j + c] - motion.hands[base + c]
            + motion.pose[(f * N_POSE + wrist) * 3 + c];
      valid.fill(motion.handValid[f * 2 + k] && motion.poseValid[f] ? 1 : 0, out, out + N_HAND);
    });
  }
  return { names, xyz, valid };
}

/** Builds the C3D parameter section. */
class Params {
  private groups: { id: number; name: string; desc: string; params: Uint8Array[] }[] = [];
  private enc = new TextEncoder();

  group(id: number, name: string, desc = "") {
    this.groups.push({ id, name, desc, params: [] });
  }

  private add(name: string, type: number, dims: number[], data: Uint8Array, desc: string) {
    const g = this.groups[this.groups.length - 1];
    const nameBytes = this.enc.encode(name), descBytes = ascii(desc);
    const body = concat([new Uint8Array([type & 0xff, dims.length]), new Uint8Array(dims), data,
                         new Uint8Array([descBytes.length]), descBytes]);
    const head = new Uint8Array(4 + nameBytes.length);
    head[0] = nameBytes.length; head[1] = g.id;
    head.set(nameBytes, 2);
    new DataView(head.buffer).setInt16(2 + nameBytes.length, 2 + body.length, true);
    g.params.push(concat([head, body]));
  }

  int16(name: string, value: number | number[], desc = "") {
    const values = Array.isArray(value) ? value : [value];
    const data = new Uint8Array(2 * values.length);
    values.forEach((v, i) => new DataView(data.buffer).setInt16(2 * i, v, true));
    this.add(name, 2, Array.isArray(value) ? [values.length] : [], data, desc);
  }

  float(name: string, value: number, desc = "") {
    const data = new Uint8Array(4);
    new DataView(data.buffer).setFloat32(0, value, true);
    this.add(name, 4, [], data, desc);
  }

  text(name: string, value: string, desc = "") {
    this.add(name, -1, [value.length], ascii(value), desc);
  }

  texts(name: string, values: string[], desc = "") {
    const width = Math.max(1, ...values.map(v => v.length));
    this.add(name, -1, [width, values.length], ascii(values.map(v => v.padEnd(width)).join("")), desc);
  }

  build(): Uint8Array {
    const parts: Uint8Array[] = [];
    for (const g of this.groups) {
      const name = this.enc.encode(g.name), desc = ascii(g.desc);
      const head = new Uint8Array(4 + name.length + 1 + desc.length);
      head[0] = name.length; head[1] = -g.id & 0xff;
      head.set(name, 2);
      new DataView(head.buffer).setInt16(2 + name.length, 2 + 1 + desc.length, true);
      head[4 + name.length] = desc.length;
      head.set(desc, 5 + name.length);
      parts.push(head, ...g.params);
    }
    parts.push(new Uint8Array(4)); // a final zero-length record ends the section
    return concat(parts);
  }
}

function ascii(s: string) {
  return Uint8Array.from(s, ch => ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 63);
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function writeC3d(motion: Motion, software = "Mocap Studio"): Uint8Array {
  const { names, xyz, valid } = markerTracks(motion);
  const n = motion.n, m = names.length;

  // The data start depends on the parameter section's size, which includes DATA_START itself;
  // its size doesn't depend on its value, so build once to measure, then for real.
  const params = (dataStart: number) => {
    const p = new Params();
    p.group(1, "POINT", "3-D point parameters");
    p.int16("USED", m, "Number of 3-D points");
    p.float("SCALE", -1, "Negative: data are floats");
    p.float("RATE", motion.fps, "Frames per second");
    p.int16("DATA_START", dataStart, "First block of 3-D data");
    p.int16("FRAMES", Math.min(n, 32767), "Number of frames");
    p.texts("LABELS", names.map(s => s.slice(0, 32)), "Point labels");
    p.texts("DESCRIPTIONS", names.map(() => "MediaPipe landmark"), "Point descriptions");
    p.text("UNITS", "mm", "Distance units");
    p.group(2, "ANALOG", "Analog data parameters");
    p.int16("USED", 0, "Number of analog channels");
    p.float("RATE", 0, "Analog samples per second (none)");
    p.float("GEN_SCALE", 1, "General scale factor");
    p.group(3, "TRIAL", "Trial parameters");
    p.int16("ACTUAL_START_FIELD", [1, 0], "First frame");
    p.int16("ACTUAL_END_FIELD", [(n & 0xffff) << 16 >> 16, n >> 16], "Last frame");
    p.group(4, "MANUFACTURER", "Writer");
    p.text("COMPANY", "Mocap Studio");
    p.text("SOFTWARE", software);
    return p.build();
  };

  const blocks = Math.ceil((params(0).length + 4) / BLOCK);
  const dataStart = 2 + blocks;
  const section = new Uint8Array(blocks * BLOCK);
  section.set([1, 0x50, blocks, 84]); // 84: Intel byte order
  section.set(params(dataStart), 4);

  const header = new Uint8Array(BLOCK);
  const h = new DataView(header.buffer);
  h.setUint8(0, 2); h.setUint8(1, 0x50);        // parameters start in block 2
  h.setInt16(2, m, true); h.setInt16(4, 0, true); // points, analog measurements per frame
  h.setInt16(6, 1, true); h.setUint16(8, Math.min(n, 65535), true); // first and last frame
  h.setInt16(10, 10, true); h.setFloat32(12, -1, true); // max interpolation gap, scale (float data)
  h.setInt16(16, dataStart, true); h.setInt16(18, 0, true); // data block, analog samples per frame
  h.setFloat32(20, motion.fps, true);

  const dataBytes = n * m * 16;
  const data = new Uint8Array(Math.ceil(dataBytes / BLOCK) * BLOCK);
  const d = new DataView(data.buffer);
  for (let i = 0; i < n * m; i++) {
    const ok = valid[i] === 1;
    const [x, y, z] = [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]].map(v => (ok && !Number.isNaN(v) ? v : 0));
    // Y-up metres → Z-up millimetres: (x, y, z) → (x, -z, y), still right-handed.
    d.setFloat32(16 * i, ok ? x * 1000 : 0, true);
    d.setFloat32(16 * i + 4, ok ? -z * 1000 : 0, true);
    d.setFloat32(16 * i + 8, ok ? y * 1000 : 0, true);
    d.setFloat32(16 * i + 12, ok ? 0 : -1, true);
  }
  return concat([header, section, data]);
}
