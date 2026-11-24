"""MediaPipe object detection, gesture recognition and pose estimation on camera frames."""

import logging
import time
import urllib.request
from pathlib import Path
from threading import Condition, Thread

import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python import vision

log = logging.getLogger(__name__)

MODEL_URL = "https://storage.googleapis.com/mediapipe-models/"
MODELS = {
    "objects": "object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite",
    "gestures": "gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task",
    "poses": "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
}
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
        urllib.request.urlretrieve(MODEL_URL + MODELS[name], path)
    return path


class Vision:
    """Runs the enabled MediaPipe tasks in a background thread and publishes results."""

    def __init__(self, camera, model_dir: Path, rotate: int = 0):
        self.camera = camera
        self.rotate = rotate
        self.enabled = {name: True for name in MODELS}
        self.results = {}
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
                base_options=base("gestures"), running_mode=video, num_hands=2,
            )
        )
        self.pose_landmarker = vision.PoseLandmarker.create_from_options(
            vision.PoseLandmarkerOptions(
                base_options=base("poses"), running_mode=video, num_poses=2,
            )
        )

    def start(self):
        Thread(target=self._loop, daemon=True).start()

    def wait_results(self, timeout=5.0):
        with self.condition:
            self.condition.wait(timeout)
            return self.results

    def _loop(self):
        last = time.monotonic()
        while True:
            try:
                results = self._process()
            except Exception:
                log.exception("Inference failed")
                time.sleep(1)
                continue
            now = time.monotonic()
            results["fps"] = round(1 / max(now - last, 1e-6), 1)
            last = now
            with self.condition:
                self.results = results
                self.condition.notify_all()

    def _process(self):
        frame = self.camera.capture_rgb()
        if self.rotate in ROTATIONS:
            frame = cv2.rotate(frame, ROTATIONS[self.rotate])
        height, width = frame.shape[:2]
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame)
        timestamp = time.monotonic_ns() // 1_000_000
        results = {"objects": [], "hands": [], "poses": []}

        if self.enabled["objects"]:
            for det in self.object_detector.detect_for_video(image, timestamp).detections:
                box = det.bounding_box
                category = det.categories[0]
                results["objects"].append({
                    "label": category.category_name,
                    "score": round(category.score, 2),
                    "box": [box.origin_x / width, box.origin_y / height,
                            box.width / width, box.height / height],
                })

        if self.enabled["gestures"]:
            result = self.gesture_recognizer.recognize_for_video(image, timestamp)
            for gestures, handedness, landmarks in zip(
                result.gestures, result.handedness, result.hand_landmarks
            ):
                results["hands"].append({
                    "gesture": gestures[0].category_name,
                    "score": round(gestures[0].score, 2),
                    "handedness": handedness[0].category_name,
                    "landmarks": [[lm.x, lm.y] for lm in landmarks],
                })

        if self.enabled["poses"]:
            result = self.pose_landmarker.detect_for_video(image, timestamp)
            for landmarks in result.pose_landmarks:
                results["poses"].append([[lm.x, lm.y, lm.visibility] for lm in landmarks])

        return results
