// The solver and exporters on poses with known answers.
import { describe, expect, it } from "vitest";
import { exportTake, preview } from "./index";
import { H, N_HAND, N_POSE, P } from "./landmarks";
import { apply, cross, eulerZXY, matrixZXY, mul, normalize, sub, add, scale, dot, type Mat3, type Vec3 } from "./linalg";
import { resample, solveRoot, type Motion } from "./process";
import { defaultProportions, positions, restMarks, solve } from "./skeleton";
import { takeDocument, type TakeFrame } from "./take";

let seed = 1;
const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());

const rot = (axis: 0 | 1 | 2, deg: number): Mat3 => matrixZXY(axis === 2 ? [deg, 0, 0] : axis === 0 ? [0, deg, 0] : [0, 0, deg]);
const close = (a: number[], b: number[], tol = 1e-6) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(tol));
};
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function rest() {
  const m = restMarks(defaultProportions());
  return { pose: m.pose.map(p => [...p] as Vec3), hands: m.hands.map(h => h.map(p => [...p] as Vec3)) as Vec3[][] };
}

function motionFrom(pose: Vec3[], hands: Vec3[][]): Motion {
  return {
    n: 1, fps: 30, pose: Float64Array.from(pose.flat()), hands: Float64Array.from(hands.flat(2)),
    poseValid: Uint8Array.of(1), handValid: Uint8Array.of(1, 1),
  };
}

describe("rotations", () => {
  it("round-trips ZXY Euler angles", () => {
    for (let i = 0; i < 200; i++) {
      const a: Vec3 = [random() * 360 - 180, random() * 178 - 89, random() * 360 - 180];
      close(eulerZXY(matrixZXY(a)), a);
    }
  });
});

describe("skeleton", () => {
  it("solves the rest pose to identity rotations", () => {
    const { pose, hands } = rest();
    const solved = solve(motionFrom(pose, hands), defaultProportions());
    solved.local[0].forEach(m => close(m, IDENTITY));
    const pos = positions(solved)[0], rig = solved.rig;
    close(pos[rig.index("LeftForeArm")], pose[P.L_ELBOW]);
    close(pos[rig.index("RightFoot")], pose[P.R_ANKLE]);
  });

  it("puts body yaw and travel on the root", () => {
    const { pose, hands } = rest();
    const r = rot(1, 30);
    const hip: Vec3 = [(pose[P.L_HIP][0] + pose[P.R_HIP][0]) / 2, (pose[P.L_HIP][1] + pose[P.R_HIP][1]) / 2, (pose[P.L_HIP][2] + pose[P.R_HIP][2]) / 2];
    const moved = pose.map(p => add(add(apply(r, sub(p, hip)), hip), [0.5, 0, -1]));
    const solved = solve(motionFrom(moved, hands.map(h => h.map(p => apply(r, p)))), defaultProportions());
    const hips = solved.rig.index("Hips");
    close(solved.local[0][hips], r);
    solved.local[0].forEach((m, i) => { if (i !== hips) close(m, IDENTITY); });
    close(solved.root[0], add(hip, [0.5, 0, -1]));
  });

  it("reproduces a lowered, bent arm", () => {
    const { pose, hands } = rest();
    const sh = pose[P.L_SHOULDER];
    const lower = rot(2, -70); // the left arm (+X) swings down about Z
    for (const i of [P.L_ELBOW, P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB]) pose[i] = add(sh, apply(lower, sub(pose[i], sh)));
    hands[0] = hands[0].map(p => apply(lower, p));
    const el = pose[P.L_ELBOW];
    // Bend the elbow so the forearm points forward (+Z): Rodrigues about the bend axis.
    const fore = sub(pose[P.L_WRIST], el);
    const k = normalize(cross(fore, [0, 0, 1]));
    const K = [0, -k[2], k[1], k[2], 0, -k[0], -k[1], k[0], 0];
    const KK = mul(K, K);
    let rb = IDENTITY.map((v, i) => v + Math.sin(-Math.PI / 2) * K[i] + (1 - Math.cos(-Math.PI / 2)) * KK[i]);
    if (dot(apply(rb, fore), [0, 0, 1]) < 0) rb = [rb[0], rb[3], rb[6], rb[1], rb[4], rb[7], rb[2], rb[5], rb[8]];
    for (const i of [P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB]) pose[i] = add(el, apply(rb, sub(pose[i], el)));
    hands[0] = hands[0].map(p => apply(rb, p));

    const solved = solve(motionFrom(pose, hands), defaultProportions());
    const pos = positions(solved)[0], rig = solved.rig;
    close(pos[rig.index("LeftForeArm")], pose[P.L_ELBOW]);
    close(pos[rig.index("LeftHand")], pose[P.L_WRIST]);
    // The hand keeps its shape: the fingertip lands where the rotated hand says.
    close(pos[rig.index("LeftHandIndex3")], add(pose[P.L_WRIST], hands[0][7]));
  });

  it("curls a finger about the knuckle line", () => {
    const { pose, hands } = rest();
    const [, b, c, d] = H.FINGERS[1][1];
    const hinge = hands[0][b];
    const r = rot(2, -60);
    for (const i of [c, d]) hands[0][i] = add(hinge, apply(r, sub(hands[0][i], hinge)));
    const solved = solve(motionFrom(pose, hands), defaultProportions());
    close(solved.local[0][solved.rig.index("LeftHandIndex2")], r);
  });
});

describe("clean-up", () => {
  it("recovers the camera-space position of the body", () => {
    const { pose } = rest();
    const hip = scale(add(pose[P.L_HIP], pose[P.R_HIP]), 0.5);
    const world = pose.map(p => { const v = sub(p, hip); return [v[0], -v[1], -v[2]] as Vec3; });
    const t: Vec3 = [0.3, -0.1, 3.2], fov = 70, aspect = 16 / 9;
    const f = 0.5 / Math.tan((fov * Math.PI) / 360);
    const image = world.map(p => { const c = add(p, t); return [0.5 + (f * c[0]) / c[2], 0.5 + (aspect * f * c[1]) / c[2], 1]; });
    close(solveRoot(world.flat(), image.flat(), aspect, fov)!, t);
  });

  it("interpolates short gaps only", () => {
    const t = [0, 0.1, 0.2, 1.5, 1.6];
    const times = Float64Array.from({ length: 33 }, (_, i) => i * 0.05);
    const { values, valid } = resample(t, Float64Array.from(t, x => x * 10), 1, [1, 1, 1, 1, 1], times, 0.5);
    times.forEach((x, i) => {
      if (x <= 0.2 + 1e-9) { expect(valid[i]).toBe(1); expect(Math.abs(values[i] - x * 10)).toBeLessThan(1e-9); }
      if (x > 0.25 && x < 1.45) expect(valid[i]).toBe(0);
    });
  });
});

/** A swaying take with a known camera, and a left hand missing for frames 10-30. */
function syntheticTake(n = 40) {
  const { pose, hands } = rest();
  const fov = 65, aspect = 16 / 9, f = 0.5 / Math.tan((fov * Math.PI) / 360);
  const hip = scale(add(pose[P.L_HIP], pose[P.R_HIP]), 0.5);
  const frames: TakeFrame[] = [];
  for (let i = 0; i < n; i++) {
    const r = rot(1, 20 * Math.sin(i / 8));
    const world = pose.map(p => { const v = apply(r, sub(p, hip)); return [v[0] + 0.003 * gauss(), -v[1] + 0.003 * gauss(), -v[2] + 0.003 * gauss()] as Vec3; });
    const image = world.map(p => {
      const c = add(p, [0.1 * Math.sin(i / 10), 0, 3 + i * 0.01]);
      return [0.5 + (f * c[0]) / c[2], 0.5 + (aspect * f * c[1]) / c[2], 0.99] as Vec3;
    });
    const hand = (k: number) => ({
      world: hands[k].map(p => { const v = apply(r, p); return [v[0], -v[1], -v[2]] as Vec3; }),
      image: Array.from({ length: N_HAND }, () => [0.5, 0.5] as [number, number]),
    });
    frames.push({ t: i / 24, pose: { world, image }, hands: { left: i >= 10 && i <= 30 ? null : hand(0), right: hand(1) } });
  }
  return takeDocument("t1", "Test", "2026-01-01", { width: 1600, height: 900, fov }, frames);
}

describe("export", () => {
  it("writes well-formed BVH", () => {
    const text = exportTake(syntheticTake(), "bvh", { fps: 30, units: "cm" }) as string;
    const [head, motion] = text.split("MOTION\n");
    const channels = head.split("\n").filter(l => l.includes("CHANNELS")).reduce((s, l) => s + Number(l.trim().split(/\s+/)[1]), 0);
    const lines = motion.trim().split("\n");
    const n = Number(lines[0].split(":")[1]);
    expect(lines[1].startsWith("Frame Time: 0.0333")).toBe(true);
    expect(n).toBe(Math.floor((39 / 24) * 30) + 1);
    expect(lines.length).toBe(n + 2);
    lines.slice(2).forEach(l => expect(l.split(" ").length).toBe(channels));
    expect(head.split("{").length).toBe(head.split("}").length);
    expect(lines[2].split(" ").every(x => Number.isFinite(Number(x)))).toBe(true);
  });

  it("previews the BVH skeleton on the floor, with travel", () => {
    const pv = preview(syntheticTake(), { fps: 30, root_mode: "full" });
    expect(pv.joints[0]).toBe("Hips");
    expect(pv.frames[0].length).toBe(3 * pv.joints.length);
    const lows = pv.frames.map(f => Math.min(...f.filter((_, i) => i % 3 === 1))).sort((a, b) => a - b);
    expect(Math.abs(lows[Math.floor(lows.length * 0.05)])).toBeLessThan(0.05);
    expect(Math.abs(pv.frames[0][0])).toBeLessThan(0.01);
    expect(Math.abs(pv.frames[0][2])).toBeLessThan(0.01);
    // The camera moved the subject 0.39 m further away.
    expect(pv.frames[pv.frames.length - 1][2]).toBeLessThan(-0.3);
  });

  it("writes C3D with every marker and flags unseen ones", () => {
    const data = exportTake(syntheticTake(), "c3d", { fps: 30 }) as Uint8Array;
    const view = new DataView(data.buffer, data.byteOffset);
    expect(view.getUint8(1)).toBe(0x50);
    const points = view.getInt16(2, true), last = view.getUint16(8, true);
    expect(points).toBe(N_POSE + 2 * N_HAND);
    expect(view.getFloat32(20, true)).toBe(30);
    const start = (view.getInt16(16, true) - 1) * 512;
    const text = new TextDecoder().decode(data.subarray(512, start));
    expect(text).toContain("nose");
    expect(text).toContain("right_hand_pinky_tip");
    const at = (frame: number, point: number, c: number) => view.getFloat32(start + (frame * points + point) * 16 + 4 * c, true);
    expect(data.length - start).toBeGreaterThanOrEqual(last * points * 16);
    // Z-up millimetres: the nose is about 1.6 m up.
    expect(at(0, 0, 2)).toBeGreaterThan(1300);
    expect(at(0, 0, 2)).toBeLessThan(2000);
    // Mid-gap, the left hand's markers are flagged unseen and the right hand's aren't.
    const mid = Math.round((20 / 24) * 30);
    for (let j = 0; j < N_HAND; j++) {
      expect(at(mid, N_POSE + j, 3)).toBe(-1);
      expect(at(mid, N_POSE + N_HAND + j, 3)).toBe(0);
    }
  });
});
