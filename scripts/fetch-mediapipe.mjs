// Puts MediaPipe's WebAssembly runtime and the landmark models in static/mediapipe, so the app
// serves them itself (no CDN at runtime, works offline once cached). Models are downloaded once
// and kept; run with --force to fetch them again.
import { copyFile, mkdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "static", "mediapipe");
const force = process.argv.includes("--force");

const URL = "https://storage.googleapis.com/mediapipe-models/";
const MODELS = {
  "pose_landmarker_lite.task": "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
  "pose_landmarker_full.task": "pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
  "pose_landmarker_heavy.task": "pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task",
  "hand_landmarker.task": "hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
};

const exists = path => stat(path).then(() => true, () => false);

const wasmDir = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
await mkdir(join(out, "wasm"), { recursive: true });
for (const file of ["vision_wasm_internal.js", "vision_wasm_internal.wasm", "vision_wasm_module_internal.js", "vision_wasm_module_internal.wasm"])
  await copyFile(join(wasmDir, file), join(out, "wasm", file));

await mkdir(join(out, "models"), { recursive: true });
for (const [name, path] of Object.entries(MODELS)) {
  const dest = join(out, "models", name);
  if (!force && (await exists(dest))) continue;
  process.stdout.write(`Downloading ${name}… `);
  const res = await fetch(URL + path);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  await writeFile(dest + ".part", Buffer.from(await res.arrayBuffer()));
  await rename(dest + ".part", dest);
  console.log("done");
}
