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
  peak speed and main direction; needs *Motion* on), which object in the grab view is held, and the window view's
  head tracking and distance.
- **3D view** (below the video) – one articulated humanoid per tracked person, built from
  MediaPipe's metric 3D *world* landmarks, with 21-joint hand models attached at the wrists (hands
  with no body nearby float on their own, enlarged). People keep their colour while tracked, are
  placed across the floor by where they stand in the image, and are eased towards each detection
  at 60 fps; low-confidence limbs are drawn translucent. The camera auto-frames everyone until you
  orbit (double-click to resume). **Record** captures the motion, **Play** loops it,
  **Download/Load** save and restore it as JSON. Needs *Pose* (bodies) and *Gestures* or *Sign*
  (hands) switched on. Rendered with [three.js](https://threejs.org) r170 (MIT), vendored in
  `static/vendor` so the page works offline.
- **Grab** (below the 3D view) – a walled box of six physics objects (cube, ball, marble, crate,
  can, plank) you pick up and throw by hand. The point between your thumb and index tips steers a
  cursor over the view, and the object a pinch would take glows faintly: **pinch** to grab the
  object under the cursor, or failing that the one whose edge is nearest it (within 8% of the view
  height), judged where the cursor was 0.15 s before the pinch closed. While held it follows the
  cursor in a plane facing the camera, pushing other objects aside, and twists with your hand if
  *Rotate with hand* is on. **Open** the pinch to let go: the object keeps the velocity it was
  moving at (×1.3), so letting go mid-swing throws it. A pinch is thumb tip to index tip under 0.3
  palm lengths (released above 0.45), measured on the hand's world landmarks so it works at any
  distance; a white dot between the fingertips in the 3D view shows it. With a mouse, drag an
  object to throw it; drag elsewhere to orbit. *Reset* puts everything back. Physics by
  [cannon-es](https://github.com/pmndrs/cannon-es) 0.20 (MIT), vendored next to three.js. Works on
  recorded motion too.
- **Build** (below the grab view) – a flat 16×16 voxel world edited by hand. Your index fingertip
  steers a cursor over the view (*Mirror* flips it left/right so it moves like your reflection) and
  the block face under it is highlighted: **pinch** to place a block there, **fist** to break the
  block, **✌️** to change colour. The cursor freezes at where it was 0.2 s before a gesture forms,
  so curling your fingers does not knock it off target, and each gesture acts once, so relax your
  hand between actions. Fist and ✌️ use the Gestures model's label when it is on and a finger-curl
  test on the hand landmarks otherwise. With a mouse: click to place, right-click to break, drag
  to orbit. The world is kept in the browser's local storage; *Reset* restores the flat ground.
- **Window** (below the build view) – head-coupled perspective: the screen acts as a window into a
  box of objects behind it (and one in front). Your eyes come from the Pose landmarks; their
  spacing in the image against an average 63 mm between pupils gives your distance, and the
  camera's field of view turns the point between them into a head position in metres. The scene
  is drawn with an off-axis projection from there through the canvas's physical rectangle on the
  screen, so it shifts as you walk around like a real window. Only one person drives it at a
  time: whoever it is following, else whoever is nearest. Pick the **Screen** (MacBook Pro 14" or
  27" 16:9; guessed from the screen's shape) and **Camera** (Pi Camera 3 66°, Wide 102°, v2 62°,
  or a ~65° webcam); for accuracy, sit at a measured distance and press **Calibrate**, which
  fixes both the field of view and your own eye spacing. **⛶ Fullscreen** makes the window the
  whole screen, which is far more convincing. On the MacBook Pro 14" screen setting, the box is the
  keyboard deck carried on behind the screen: the floor is the deck's plane, the side walls stand
  on its edges (31.26 cm apart, drawn as white lines that continue the real edges), and it tilts
  with the lid, read live from the hinge sensor (`lid.py`, via `hidapi`; MacBook Pros from 2019
  on) when the server runs on the Mac, otherwise assumed to be 110°. Assumes the camera
  is centred on the screen's top edge, facing the same way as the screen; needs *Pose* on.

Every view, the video included, has a **⛶ Fullscreen** button (Esc to leave).

Every view has a **Mirror** checkbox, remembered per browser, so it moves like your reflection:
the video (and its overlays, with text kept readable), the 3D view, the grab and build views (the
cursor follows your hand left/right as in a mirror, and in grab your twist is reflected too; on by
default).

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
