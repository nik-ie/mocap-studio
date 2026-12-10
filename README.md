# Mocap Studio

Markerless motion capture from a webcam (or the Raspberry Pi camera), or from your own videos,
exported to standard formats. Built on MediaPipe's body (33 points) and hand (21 points each)
landmark models.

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

Needs [uv](https://docs.astral.sh/uv/) and Node.js 20+.

```sh
uv sync
(cd frontend && npm install && npm run build)
uv run mocap-studio          # http://localhost:8000
```

Models download to `models/` on first use; takes, uploads and settings live in `data/`.

On macOS the first run needs camera permission for your terminal (System Settings › Privacy &
Security › Camera, then restart the terminal). Without a camera the app still runs for importing
and exporting.

Options: `--camera` (webcam index, video file or stream URL, or `none`; also changeable in
Settings), `--rotate`, `--port`, `--width`/`--height`/`--fps`, `--data-dir`, `--models-dir`.

### Developing the interface

```sh
uv run mocap-studio                 # API on :8000
cd frontend && npm run dev          # UI with hot reload on :5173, proxying the API
npm run check                       # type-check
```

```sh
uv run pytest                       # mocap solver and exporters
```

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

```
src/vision_hackathon/
  server.py      Flask app: JSON API, live event stream, MJPEG camera stream, serves the UI
  camera.py      rpicam-vid on a Pi, OpenCV elsewhere; switchable at runtime
  tracking.py    pose + hand landmarkers on one frame; matches hands to the body's wrists
  live.py        live tracking loop and recording
  importer.py    staged uploads, video import and re-track jobs
  media.py       video stills, a pose check on one frame, and which-way-up detection
  library.py     takes on disk (data/takes/<id>/take.json + video)
  settings.py    capture settings shared by every open page
  mocap/         take format, clean-up, skeleton solver, BVH and C3D writers
frontend/        SvelteKit single-page app (Svelte 5, TypeScript, three.js)
  src/lib/api.ts, types.ts      typed API client
  src/lib/stores/               live connection, recorder, library, preferences, theme, toasts
  src/lib/gamepad/              Gamepad API input, spatial focus navigation, button glyphs
  src/lib/three/                3D stage and skeleton figures
  src/lib/components/           ui/ kit, shell/, capture/, import/, library/, controls/
  src/routes/                   Capture, Import, Library (+ take page), Settings
```

## Raspberry Pi

Still supported: on a Pi 4 the camera is read from `rpicam-vid`, and the *Lite* body model keeps
tracking real-time. mediapipe is pinned to 0.10.18 because newer aarch64 wheels need CPU
features the Pi 4 lacks, and that release only ships Python ≤ 3.12 wheels. The Pi camera is often
mounted sideways: set *Camera rotation* in the app.

Build the interface on your laptop and deploy with `./deploy.sh` (pushes the branch and copies
`frontend/build` over). Run on boot with `vision-hackathon.service`.
