// Shared setup for the 3D views: renderer, camera with orbit controls, lights, a floor with a grid,
// and resizing to fit the container.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export function createView(container, { camera: cameraAt, target, sun: sunAt, shadow, fog = [8, 16],
                                        floorRadius = 8, grid: [gridSize, gridDivisions] = [16, 32] }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x181818);
  scene.fog = new THREE.Fog(0x181818, ...fog);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, fog[1] * 3);
  camera.position.set(...cameraAt);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...target);
  controls.enableDamping = true;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x303030, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(...sunAt);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, shadow);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(floorRadius, 48),
    new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new THREE.GridHelper(gridSize, gridDivisions, 0x3a3a3a, 0x2a2a2a);
  grid.position.y = 0.001;
  scene.add(grid);

  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }).observe(container);

  return { renderer, scene, camera, controls };
}
