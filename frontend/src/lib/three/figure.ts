// A skeleton figure: joints as spheres and bones as capsules, drawn with two instanced meshes so
// a full body with both hands (~75 joints) costs two draw calls. Left-side parts are cyan,
// right-side orange and the centre line light grey, the usual mocap convention for telling
// sides apart at a glance.
import * as THREE from "three";
import { theme, type ThemeName } from "$lib/stores/theme.svelte";

export type Side = "left" | "right" | "centre";

// Deeper colours on the light stage, so the figure keeps its contrast; the centre line flips
// from light grey to slate.
export const SIDE_COLORS: Record<ThemeName, Record<Side, number>> = {
  dark: { left: 0x35c9e8, right: 0xff9a3c, centre: 0xd9dee7 },
  light: { left: 0x0a9ec4, right: 0xf07a10, centre: 0x4b5563 },
};

export interface Bone {
  a: number;
  b: number;
  radius: number;
  side: Side;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(), d: new THREE.Vector3(), p: new THREE.Vector3() };

export class Figure {
  group = new THREE.Group();
  private joints: THREE.InstancedMesh;
  private bones: THREE.InstancedMesh;
  private jointCount: number;
  private boneList: Bone[];
  private jointRadius: number[];
  private material: THREE.MeshStandardMaterial;
  private unwatch: () => void;

  constructor(jointSides: Side[], bones: Bone[], jointRadius: number[] | number = 0.022) {
    this.jointCount = jointSides.length;
    this.boneList = bones;
    this.jointRadius = typeof jointRadius === "number" ? jointSides.map(() => jointRadius) : jointRadius;
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1, transparent: true });
    this.joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), this.material, jointSides.length);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 12, 1), this.material, bones.length);
    for (const mesh of [this.joints, this.bones]) {
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
    }
    const color = new THREE.Color();
    this.unwatch = theme.watch(name => {
      const colors = SIDE_COLORS[name];
      jointSides.forEach((s, i) => this.joints.setColorAt(i, color.setHex(colors[s])));
      bones.forEach((b, i) => this.bones.setColorAt(i, color.setHex(colors[b.side])));
      for (const mesh of [this.joints, this.bones]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  }

  set opacity(v: number) {
    this.material.opacity = v;
  }

  /**
   * Pose the figure. `points` holds x, y, z per joint; `visible(i)` hides joints (and their
   * bones) that weren't tracked.
   */
  update(points: ArrayLike<number>, visible: (i: number) => boolean = () => true) {
    const { m, q, s, d, p } = tmp;
    for (let i = 0; i < this.jointCount; i++) {
      const r = visible(i) ? this.jointRadius[i] : 0;
      p.set(points[3 * i], points[3 * i + 1], points[3 * i + 2]);
      m.compose(p, q.identity(), s.setScalar(r));
      this.joints.setMatrixAt(i, m);
    }
    this.boneList.forEach((bone, i) => {
      const a = bone.a * 3, b = bone.b * 3;
      if (!visible(bone.a) || !visible(bone.b)) {
        this.bones.setMatrixAt(i, m.makeScale(0, 0, 0));
        return;
      }
      d.set(points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]);
      const len = d.length();
      p.set(points[a] + d.x / 2, points[a + 1] + d.y / 2, points[a + 2] + d.z / 2);
      if (len > 1e-6) q.setFromUnitVectors(UP, d.divideScalar(len));
      m.compose(p, q, s.set(bone.radius, len, bone.radius));
      this.bones.setMatrixAt(i, m);
    });
    this.joints.instanceMatrix.needsUpdate = true;
    this.bones.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.unwatch();
    this.group.removeFromParent();
    this.joints.geometry.dispose();
    this.bones.geometry.dispose();
    this.material.dispose();
  }
}
