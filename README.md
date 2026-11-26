# vision-hackathon

Live preview of the Raspberry Pi 4 camera in the browser, with MediaPipe running on the Pi:

- **Objects** – EfficientDet-Lite0 (80 COCO classes: person, cup, phone, laptop, …)
- **Gestures** – hand landmarks + 👍 👎 ✌️ ✋ ✊ ☝️ 🤟
- **Pose** – body skeleton for up to 2 people
- **Sign (ASL)** – static fingerspelling letters A–Z and digits 0–9, typed into a text bar when a
  sign is held for ~0.8 s (J and Z involve motion, so only their end pose is recognised).
  Uses [asl-landmark-mlp](https://huggingface.co/nocontextdoruk/asl-landmark-mlp) by Doruk Doğular,
  trained on the ASL-HG dataset (Pranto et al., 2026). **Licence: CC BY-NC 4.0** (non-commercial,
  attribution required); the model is downloaded at runtime, not committed.
- **Motion** – dense optical flow following
  [Foundations of Computer Vision, ch. 48](https://visionbook.mit.edu/optical_flow.html):
  coarse-to-fine Lucas-Kanade on a Gaussian pyramid (σ=1 blur, `[1,-8,0,8,-1]/12` derivatives,
  warp-and-refine), shown as **arrows** or the Baker et al. (Middlebury) **colour code**
  (hue = direction, saturation = speed, legend in the corner). With **Kalman** on, each pixel's
  velocity is tracked by a Kalman filter whose measurement information is the LK structure tensor,
  so edges only update the motion across them (aperture problem); off shows raw per-frame-pair flow
  masked by the book's Harris reliability test `det(A) - 0.05 tr(A)² > 2`. See `motion.py`.
- **Stats pane** (over the video, toggle with *Stats*) – detection rates, tracked objects with
  counts and best score, people and hands (with gesture and sign per hand), the signs showing now
  and every sign seen this session with how often, a **MOVING / still** flag from the optical
  flow (on when over 1% of the field moves faster than 0.05 frame widths/s, with the share moving,
  peak speed and main direction; needs *Motion* on), and whether the cube in the grab view is held.
- **3D view** (below the video) – one articulated humanoid per tracked person, built from
  MediaPipe's metric 3D *world* landmarks, with 21-joint hand models attached at the wrists (hands
  with no body nearby float on their own, enlarged). People keep their colour while tracked, are
  placed across the floor by where they stand in the image, and are eased towards each detection
  at 60 fps; low-confidence limbs are drawn translucent. The camera auto-frames everyone until you
  orbit (double-click to resume). **Record** captures the motion, **Play** loops it,
  **Download/Load** save and restore it as JSON. Needs *Pose* (bodies) and *Gestures* or *Sign*
  (hands) switched on. Rendered with [three.js](https://threejs.org) r170 (MIT), vendored in
  `static/vendor` so the page works offline.
- **Grab** (below the 3D view) – pinch thumb and index together to pick up a cube in a second
  3D scene; while pinched it follows your hand's movement (×3) and twist since the pinch began,
  and stays put when you let go. A pinch is thumb tip to index tip under 0.3 palm lengths (released
  above 0.45), measured on the hand's world landmarks so it works at any distance; a white dot
  between the fingertips in the 3D view shows it. Hands attached to a body move in full 3D with
  the arm; free-floating hands (no body detected) only move left/right and up/down. Works on
  recorded motion too.
- **Build** (below the grab view) – a flat 16×16 voxel world edited by hand. Your index fingertip
  steers a cursor over the view (*Mirror* flips it left/right so it moves like your reflection) and
  the block face under it is highlighted: **pinch** to place a block there, **fist** to break the
  block, **✌️** to change colour. The cursor freezes at where it was 0.2 s before a gesture forms,
  so curling your fingers does not knock it off target, and each gesture acts once, so relax your
  hand between actions. Fist and ✌️ use the Gestures model's label when it is on and a finger-curl
  test on the hand landmarks otherwise. With a mouse: click to place, right-click to break, drag
  to orbit. The world is kept in the browser's local storage; *Reset* restores the flat ground.

Every view has a **Mirror** checkbox, remembered per browser, so it moves like your reflection:
the video (and its overlays, with text kept readable), the 3D view, the grab view (your hand's
movement and twist are reflected onto the cube) and the build view (the cursor follows your
fingertip left/right as in a mirror; on by default).

The video is a full-rate MJPEG stream from `rpicam-vid`; inference runs separately on half-res
frames and its results are pushed to the browser over server-sent events and drawn on a canvas.
Each task can be toggled from the page (fewer tasks → higher detection fps).

## Why Python 3.12 / mediapipe 0.10.18

mediapipe ≥ 1.0 aarch64 wheels require ARMv8 crypto extensions (AES), which the Pi 4's
Cortex-A72 lacks, so they abort on import. 0.10.18 is the last working release and only ships
Python ≤ 3.12 wheels. picamera2 is tied to the system Python (3.13), so the camera is read from an
`rpicam-vid` subprocess instead.

## Running on the Pi

```sh
uv sync
uv run camera-server        # http://<pi-ip>:8000
```

## Running on a Mac (or any machine with a webcam)

The same command works: without `rpicam-vid` on the PATH it falls back to OpenCV webcam 0.
On macOS, the first run needs camera permission for your terminal app (System Settings →
Privacy & Security → Camera), then restart the terminal.

```sh
uv sync
uv run camera-server                          # built-in webcam, http://localhost:8000
uv run camera-server --camera 1               # another camera
uv run camera-server --camera clip.mp4        # loop a video file
```

Options: `--camera`, `--port`, `--width`, `--height`, `--fps`, `--rotate {0,90,180,270}` (default
90 for the Pi camera, which is mounted sideways, else 0; it can also be changed from the page's
*Rotate* menu, which applies to every open page until the server restarts), `--max-people` / `--max-hands` (default
2 on the Pi, 4 elsewhere), `--models-dir`. Models are downloaded to
`models/` on first run.

## Deploying from your laptop

The Pi holds a git checkout that accepts pushes (`receive.denyCurrentBranch=updateInstead`):

```sh
git remote add pi twogirlsonepi@10.64.208.177:vision_hackathon
./deploy.sh
```

Optional: run on boot with systemd:

```sh
sudo cp vision-hackathon.service /etc/systemd/system/
sudo systemctl enable --now vision-hackathon
```

## Endpoints

- `/` – preview page with overlays
- `/stream.mjpg` – raw MJPEG stream
- `/snapshot.jpg` – latest frame
- `/events` – detection results (SSE, JSON, coordinates normalised to the rotated frame)
- `/api/modes` – GET/POST `{"objects", "gestures", "poses", "signs", "motion", "kalman": bool}`
