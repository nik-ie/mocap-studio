// A 3D stage for the viewports: renderer, studio lighting, a floor grid, mouse orbit controls,
// controller orbit (right stick) and zoom (triggers), and optional auto-framing of a subject.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { gamepad } from "$lib/gamepad/gamepad.svelte";
import { theme, type ThemeName } from "$lib/stores/theme.svelte";

interface ScenePalette {
  background: number;
  floor: number;
  grid: [number, number]; // centre lines, other lines
  ring: number;
  sky: number;
  ground: number;          // hemisphere light colours
  hemisphere: number;      // its intensity
}

const PALETTES: Record<ThemeName, ScenePalette> = {
  dark: { background: 0x0d0f12, floor: 0x15181d, grid: [0x2c323b, 0x1f242b], ring: 0x3a4250,
    sky: 0xdfe8ff, ground: 0x1a1c20, hemisphere: 1.4 },
  light: { background: 0xe4e8ee, floor: 0xd6dce4, grid: [0xaeb7c3, 0xc4cbd5], ring: 0x8e99a8,
    sky: 0xffffff, ground: 0xb9c0ca, hemisphere: 1.6 },
};
const VIEW_DIR = new THREE.Vector3(0.35, 0.28, 1).normalize();

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
  controls: OrbitControls;
  /** When true the camera follows the subject; any manual orbit turns it off. */
  autoFrame = true;
  /** Rendered each frame before drawing. */
  onFrame: ((dt: number, now: number) => void) | null = null;
  /** Whether the controller's right stick orbits this stage, and its triggers zoom. */
  padControl = true;
  padZoom = true;

  private bounds = new THREE.Box3();
  private observer: ResizeObserver;
  private raf = 0;
  private last = performance.now();
  private unwatch: () => void;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = "block";
    container.appendChild(this.renderer.domElement);

    const fog = new THREE.Fog(0, 10, 28);
    this.scene.fog = fog;
    this.camera.position.set(1.2, 1.5, 4.2);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.95, 0);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 25;
    this.controls.addEventListener("start", () => (this.autoFrame = false));
    this.renderer.domElement.addEventListener("dblclick", () => this.resetView());

    const hemi = new THREE.HemisphereLight();
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 6, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 20 });
    key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6aa8ff, 0.8);
    rim.position.set(-4, 3, -5);
    this.scene.add(rim);

    const floorMaterial = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    let grid: THREE.GridHelper | null = null;
    // Origin marker: where a take starts.
    const ringMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.3, 48), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.002;
    this.scene.add(ring);

    this.unwatch = theme.watch(name => {
      const p = PALETTES[name];
      this.scene.background = new THREE.Color(p.background);
      fog.color.setHex(p.background);
      hemi.color.setHex(p.sky);
      hemi.groundColor.setHex(p.ground);
      hemi.intensity = p.hemisphere;
      floorMaterial.color.setHex(p.floor);
      ringMaterial.color.setHex(p.ring);
      // A grid's colours are baked into its geometry, so it's rebuilt.
      if (grid) { this.scene.remove(grid); grid.dispose(); }
      grid = new THREE.GridHelper(20, 40, p.grid[0], p.grid[1]);
      grid.position.y = 0.001;
      this.scene.add(grid);
    });

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resetView() {
    this.autoFrame = true;
  }

  /** Points the auto-framing should keep in view (call each frame before rendering). */
  frame(points: Iterable<THREE.Vector3>, dt: number) {
    if (!this.autoFrame) return;
    this.bounds.makeEmpty();
    for (const p of points) this.bounds.expandByPoint(p);
    if (this.bounds.isEmpty()) return;
    const centre = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const dist = Math.max(Math.max(size.y, 1.4) * 0.62 / tan,
      Math.max(size.x, size.z, 0.8) * 0.62 / (tan * this.camera.aspect), 1.8);
    const a = 1 - Math.exp(-3 * dt);
    this.controls.target.lerp(centre, a);
    this.camera.position.lerp(this.controls.target.clone().addScaledVector(VIEW_DIR, dist), a);
  }

  private padOrbit(dt: number) {
    const { rx, ry } = gamepad.axes;
    const lt = this.padZoom ? gamepad.axes.lt : 0, rt = this.padZoom ? gamepad.axes.rt : 0;
    if (!this.padControl || (!rx && !ry && !lt && !rt)) return;
    this.autoFrame = false;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta -= rx * 2.2 * dt;
    sph.phi = THREE.MathUtils.clamp(sph.phi + ry * 1.6 * dt, 0.15, Math.PI * 0.495);
    sph.radius = THREE.MathUtils.clamp(sph.radius * Math.exp((lt - rt) * 1.5 * dt), 0.6, 25);
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(sph));
  }

  private tick(now: number) {
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    this.onFrame?.(dt, now);
    this.padOrbit(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.unwatch();
    this.observer.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
