"""MediaPipe object detection, gesture/ASL recognition and pose estimation on camera frames."""

import base64
import logging
import time
import urllib.request
from pathlib import Path
from threading import Condition, Thread

import cv2
import mediapipe as mp
import numpy as np
import onnxruntime as ort
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python import vision

from vision_hackathon.motion import KalmanFlow, OpticalFlow, harris

log = logging.getLogger(__name__)

MEDIAPIPE_URL = "https://storage.googleapis.com/mediapipe-models/"
MODELS = {
    "objects": MEDIAPIPE_URL + "object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite",
    "gestures": MEDIAPIPE_URL + "gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task",
    "poses": MEDIAPIPE_URL + "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
    # Static ASL letters/digits from hand landmarks, by Doruk Doğular (CC BY-NC 4.0).
    "signs": "https://huggingface.co/nocontextdoruk/asl-landmark-mlp/resolve/main/mlp_asl.onnx",
}
ASL_CLASSES = list("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
MOTION_SCALE = 0.02  # motion is sent as int8 multiples of this, in frame widths per second
MOTION_CELL = 4  # flow pixels per transmitted grid cell
ROTATIONS = {
    90: cv2.ROTATE_90_CLOCKWISE,
    180: cv2.ROTATE_180,
    270: cv2.ROTATE_90_COUNTERCLOCKWISE,
}


def ensure_model(name: str, model_dir: Path) -> Path:
    path = model_dir / Path(MODELS[name]).name
    if not path.exists():
        model_dir.mkdir(parents=True, exist_ok=True)
        log.info("Downloading %s model to %s", name, path)
        urllib.request.urlretrieve(MODELS[name], path)
    return path


class SignClassifier:
    """Classifies a static ASL letter or digit from 21 hand landmarks."""

    def __init__(self, model_path: Path):
        self.session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0].name

    def classify(self, landmarks, aspect: float):
        """landmarks: normalised (x, y, z) per point; aspect: image width / height."""
        pts = np.array(landmarks, dtype=np.float32)
        pts[:, 0] *= aspect  # undo the non-square normalisation so the hand isn't squashed
        pts -= pts[0]
        pts /= np.linalg.norm(pts[9]) or 1.0
        # Try the hand as-is and mirrored, so it works for either hand.
        mirrored = pts * np.array([-1, 1, 1], dtype=np.float32)
        batch = np.stack([pts.reshape(-1), mirrored.reshape(-1)])
        logits = np.concatenate([self.session.run(None, {self.input: row[None]})[0] for row in batch])
        probs = np.exp(logits - logits.max(axis=1, keepdims=True))
        probs /= probs.sum(axis=1, keepdims=True)
        row, idx = np.unravel_index(probs.argmax(), probs.shape)
        return ASL_CLASSES[idx], float(probs[row, idx])


class Vision:
    """Runs the enabled MediaPipe tasks in a background thread and publishes results."""

    def __init__(self, camera, model_dir: Path, rotate: int = 0, max_people: int = 3,
                 max_hands: int = 4):
        self.camera = camera
        self.rotate = rotate
        self.enabled = {name: True for name in MODELS} | {"motion": False, "kalman": True}
        self.flow, self.kalman = OpticalFlow(), KalmanFlow()
        self.prev_grey = self.prev_time = None
        self.results = {"objects": [], "gestures": [], "poses": [], "fps": {}}
        self.condition = Condition()

        video = vision.RunningMode.VIDEO

        def base(name):
            return BaseOptions(model_asset_path=str(ensure_model(name, model_dir)))

        self.object_detector = vision.ObjectDetector.create_from_options(
            vision.ObjectDetectorOptions(
                base_options=base("objects"), running_mode=video,
                max_results=8, score_threshold=0.4,
            )
        )
        self.gesture_recognizer = vision.GestureRecognizer.create_from_options(
            vision.GestureRecognizerOptions(
                base_options=base("gestures"), running_mode=video, num_hands=max_hands,
            )
        )
        self.sign_classifier = SignClassifier(ensure_model("signs", model_dir))
        self.pose_landmarker = vision.PoseLandmarker.create_from_options(
            vision.PoseLandmarkerOptions(
                base_options=base("poses"), running_mode=video, num_poses=max_people,
            )
        )

    def start(self):
        # One thread per task: MediaPipe releases the GIL, so they run on separate cores.
        for name, run in [
            ("objects", self._objects),
            ("gestures", self._gestures),
            ("poses", self._poses),
            ("motion", self._motion),
        ]:
            Thread(target=self._loop, args=(name, run), daemon=True).start()

    def wait_results(self, timeout=5.0):
        with self.condition:
            self.condition.wait(timeout)
            return self.results

    def _loop(self, name, run):
        last = time.monotonic()
        while True:
            # Signs reuse the gesture recognizer's hand landmarks.
            active = self.enabled[name] or (name == "gestures" and self.enabled["signs"])
            if not active:
                self._publish(name, None if name == "motion" else [], 0)
                time.sleep(0.2)
                continue
            try:
                frame = self.camera.capture_rgb()
                if self.rotate in ROTATIONS:
                    frame = cv2.rotate(frame, ROTATIONS[self.rotate])
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame)
                result = run(image, time.monotonic_ns() // 1_000_000)
            except Exception:
                log.exception("%s inference failed", name)
                time.sleep(1)
                continue
            now = time.monotonic()
            self._publish(name, result, 1 / max(now - last, 1e-6))
            last = now

    def _publish(self, name, result, fps):
        with self.condition:
            self.results = {**self.results, name: result,
                            "fps": {**self.results.get("fps", {}), name: round(fps, 1)}}
            self.condition.notify_all()

    def _objects(self, image, timestamp):
        objects = []
        for det in self.object_detector.detect_for_video(image, timestamp).detections:
            box = det.bounding_box
            category = det.categories[0]
            objects.append({
                "label": category.category_name,
                "score": round(category.score, 2),
                "box": [round(box.origin_x / image.width, 3), round(box.origin_y / image.height, 3),
                        round(box.width / image.width, 3), round(box.height / image.height, 3)],
            })
        return objects

    def _gestures(self, image, timestamp):
        result = self.gesture_recognizer.recognize_for_video(image, timestamp)
        hands = []
        for gestures, handedness, landmarks, world in zip(
            result.gestures, result.handedness, result.hand_landmarks, result.hand_world_landmarks
        ):
            hand = {
                "handedness": handedness[0].category_name,
                "landmarks": [[round(lm.x, 3), round(lm.y, 3)] for lm in landmarks],
                # Metric 3D, origin at the hand's centre: drives the 3D hand model.
                "world": [[round(lm.x, 4), round(lm.y, 4), round(lm.z, 4)] for lm in world],
            }
            if self.enabled["gestures"]:
                hand["gesture"] = gestures[0].category_name
                hand["score"] = round(gestures[0].score, 2)
            if self.enabled["signs"]:
                sign, score = self.sign_classifier.classify(
                    [[lm.x, lm.y, lm.z] for lm in landmarks], image.width / image.height
                )
                hand["sign"] = sign
                hand["sign_score"] = round(score, 2)
            hands.append(hand)
        return hands

    def _poses(self, image, timestamp):
        result = self.pose_landmarker.detect_for_video(image, timestamp)
        return [
            {
                # 4 decimals: the window view measures distance from the few pixels between the eyes.
                "image": [[round(lm.x, 4), round(lm.y, 4), round(lm.visibility, 2)] for lm in landmarks],
                # Metric 3D, origin between the hips: drives the 3D humanoid.
                "world": [[round(lm.x, 3), round(lm.y, 3), round(lm.z, 3)] for lm in world],
            }
            for landmarks, world in zip(result.pose_landmarks, result.pose_world_landmarks)
        ]

    def _motion(self, image, timestamp):
        frame = image.numpy_view()
        h, w = frame.shape[:2]
        # Flow at half the inference resolution (e.g. 180x320) keeps it cheap on the Pi.
        grey = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY), (w // 2, h // 2),
                          interpolation=cv2.INTER_AREA).astype(np.float32)
        now = timestamp / 1000
        prev, prev_time = self.prev_grey, self.prev_time
        self.prev_grey, self.prev_time = grey, now
        # A gap, or a new frame shape after a rotation change, restarts the flow and its filter.
        if prev is None or prev.shape != grey.shape or now - prev_time > 1:
            self.kalman.reset()
            return None
        dt = now - prev_time

        u, v, tensor = self.flow(prev, grey)
        if self.enabled["kalman"]:
            vu, vv = self.kalman.update(u, v, tensor, dt)
        else:
            self.kalman.reset()
            reliable = harris(*tensor) > 2
            vu, vv = np.where(reliable, u / dt, 0), np.where(reliable, v / dt, 0)

        fh, fw = grey.shape
        cells = (fw // MOTION_CELL, fh // MOTION_CELL)
        field = np.stack([cv2.resize(vu, cells, interpolation=cv2.INTER_AREA),
                          cv2.resize(vv, cells, interpolation=cv2.INTER_AREA)], axis=-1)
        q = np.clip(np.round(field / fw / MOTION_SCALE), -127, 127).astype(np.int8)
        return {
            "w": cells[0], "h": cells[1], "scale": MOTION_SCALE, "kalman": self.enabled["kalman"],
            "data": base64.b64encode(q.tobytes()).decode(),
        }
