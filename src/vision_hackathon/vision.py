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
                base_options=base("gestures"), running_mode=video, num_hands=2,
            )
        )
        self.pose_landmarker = vision.PoseLandmarker.create_from_options(
            vision.PoseLandmarkerOptions(
                base_options=base("poses"), running_mode=video, num_poses=2,
            )
        )

    def start(self):
        # One thread per task: MediaPipe releases the GIL, so they run on separate cores.
        for name, run in [
            ("objects", self._objects),
            ("gestures", self._gestures),
            ("poses", self._poses),
        ]:
            Thread(target=self._loop, args=(name, run), daemon=True).start()

    def wait_results(self, timeout=5.0):
        with self.condition:
            self.condition.wait(timeout)
            return self.results

    def _loop(self, name, run):
        last = time.monotonic()
        while True:
            if not self.enabled[name]:
                self._publish(name, [], 0)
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
        return [
            {
                "gesture": gestures[0].category_name,
                "score": round(gestures[0].score, 2),
                "handedness": handedness[0].category_name,
                "landmarks": [[round(lm.x, 3), round(lm.y, 3)] for lm in landmarks],
            }
            for gestures, handedness, landmarks in zip(
                result.gestures, result.handedness, result.hand_landmarks
            )
        ]

    def _poses(self, image, timestamp):
        result = self.pose_landmarker.detect_for_video(image, timestamp)
        return [
            [[round(lm.x, 3), round(lm.y, 3), round(lm.visibility, 2)] for lm in landmarks]
            for landmarks in result.pose_landmarks
        ]
