# Mocap Studio

Markerless motion capture from your webcam or your own videos, exported to standard formats.
Built on MediaPipe's body (33 points) and hand (21 points each) landmark models.

Everything runs in the browser: the camera, tracking (MediaPipe's WebAssembly runtime, on the
GPU where WebGL allows), solving the skeleton, and exporting. Takes and their videos are kept in
the browser's storage (IndexedDB) on that device. Nothing is uploaded, so the host only serves
static files.

- **Capture** — live tracking with the camera feed and a 3D view side by side; record takes with
  a countdown and optional auto-stop.
- **Import** — drop in an MP4/MOV/WebM and check it before anything is tracked: scrub to any
  moment, see whether the performer is found, and pick which way up it goes from the four
  orientations (the app works this out itself and pre-selects it). The whole video is then
  tracked offline, frame by frame, with the most accurate model. The video is kept with the
  take, for side-by-side review and for tracking again later (with another rotation, model or
  finger setting) without importing it again.
- **Library** — play takes back exactly as they'll export, tune clean-up (frame rate, smoothing,
  root motion), and export:
  - **BVH**: a humanoid skeleton animation (Mixamo bone names) for Blender, Maya,
    MotionBuilder, Unity, Unreal…
  - **C3D**: every landmark's trajectory, for biomechanics and optical-mocap tools
  - **JSON**: the raw take, to load back in later

  See [docs/export-formats.md](docs/export-formats.md) for why these formats, how the skeleton is
  solved, and how to open the files in Blender and elsewhere.
- **Light and dark themes** — follow the system, or pick one in Settings or quick settings.
- **Controller support** — drive everything from an Xbox or PlayStation controller while
  standing in the capture space.

## Running it

Needs Node.js 20+ and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev               # http://localhost:5173, with hot reload
```

`pnpm dev` and `pnpm build` first run `scripts/fetch-mediapipe.mjs`, which copies MediaPipe's
WebAssembly into `static/mediapipe/wasm` and downloads the landmark models (about 50 MB) into
`static/mediapipe/models`, once. The app serves them itself rather than loading them from a CDN.

```sh
pnpm check             # type-check
pnpm test              # mocap solver and exporters (Vitest)
pnpm build             # static site in build/
```

Browsers only share a camera with a secure page: `localhost`, or HTTPS anywhere else.

### Measuring

The numbers in the report come from two tools:

- **Settings → Benchmark** (`/settings/benchmark`) runs on the device in front of you. It times each
  model and delegate per frame, live tracking from start to finish, loading, and the solver and
  exporters. Then it gives you the results as JSON.
- **`pnpm evaluate`** scores saved takes (`src/lib/mocap/evaluate.ts`) on coverage, jitter before and after
  clean-up, how much bone lengths vary, and how closely the rig fits the landmarks. Point it at a folder of
  takes exported as JSON: `TAKES=path/to/takes pnpm evaluate`.

### Hosting

`Dockerfile` builds the site and serves it with nginx on port 8080; `compose.yaml` runs it:

```sh
docker compose up --build    # http://localhost:8080
```

To deploy with devpush (the home lab's deploy tool), which builds the compose file, ships the
image and serves the service with `ports` over HTTPS at `https://<app>.<dev domain>`:

```sh
devpush mocap            # private: sign-in required off the LAN
devpush mocap --open     # anyone with the link
```

Takes live in each visitor's own browser, so redeploying (or devpush expiring the app after 14
days) loses nothing; export takes to keep copies elsewhere.

## Controller

Connect a controller over USB or Bluetooth and press any button (browsers only reveal a
controller after a press). Hints along the bottom show the buttons as printed on yours.

| Xbox | PlayStation | Action |
|---|---|---|
| Menu | Options | Start / stop recording (with countdown) |
| View | Share | Quick settings: countdown, auto-stop, model, fingers, rotation, layout, mirror, theme |
| D-pad / left stick | D-pad / left stick | Move focus; left/right change the focused setting |
| A | ✕ | Select / toggle |
| B | ○ | Back / close |
| LB / RB | L1 / R1 | Previous / next section |
| X | □ | Capture: cycle layout (split, camera, 3D) |
| Y | △ | Take: play / pause |
| LT / RT | L2 / R2 | 3D view: zoom · Take: step a frame |
| Right stick, RS | Right stick, R3 | Orbit the 3D view, reset it |

Recording start and stop rumble the controller and beep, and the countdown and REC indicator
are sized to read from across the room. Keyboard: `R` record, `Q` quick settings, `Space`
play/pause.

## Layout

![System architecture](docs/architecture.svg)

```
src/lib/mocap/       take format, clean-up, skeleton solver, BVH and C3D writers (+ tests);
                     worker.ts runs previews and exports off the main thread
src/lib/tracking/    MediaPipe pose + hand landmarkers; hands matched to the body's wrists;
                     which-way-up detection for videos
src/lib/media/       opening videos, seeking frame by frame, drawing rotated frames
src/lib/storage/     IndexedDB: take summaries, frames and videos
src/lib/stores/      live camera + tracking + recording, recorder, importer, library,
                     preferences, theme, toasts
src/lib/gamepad/     Gamepad API input, spatial focus navigation, button glyphs
src/lib/three/       3D stage and skeleton figures
src/lib/components/  ui/ kit, shell/, capture/, import/, library/, controls/
src/routes/          Capture, Import, Library (+ take page), Settings
scripts/             fetch-mediapipe.mjs
Dockerfile, compose.yaml, nginx.conf   hosting
```
