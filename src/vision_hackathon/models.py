"""MediaPipe model files, downloaded on first use, and landmarker construction."""

import logging
import urllib.request
from pathlib import Path

from mediapipe.tasks.python import BaseOptions, vision

log = logging.getLogger(__name__)

URL = "https://storage.googleapis.com/mediapipe-models/"
POSE_MODELS = {
    # Lite runs in real time on a Raspberry Pi; Heavy is the most accurate, best for video import.
    "lite": URL + "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
    "full": URL + "pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    "heavy": URL + "pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task",
}
HAND_MODEL = URL + "hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task"


def ensure(url: str, model_dir: Path) -> Path:
    path = model_dir / Path(url).name
    if not path.exists():
        model_dir.mkdir(parents=True, exist_ok=True)
        log.info("Downloading %s", path.name)
        tmp = path.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(path)
    return path


MODES = {"video": vision.RunningMode.VIDEO, "image": vision.RunningMode.IMAGE}


def pose_landmarker(model_dir: Path, quality: str, min_confidence: float = 0.5,
                    mode: str = "video"):
    return vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(ensure(POSE_MODELS[quality], model_dir))),
        running_mode=MODES[mode], num_poses=1,
        min_pose_detection_confidence=min_confidence, min_pose_presence_confidence=min_confidence,
        min_tracking_confidence=min_confidence,
    ))


def hand_landmarker(model_dir: Path, min_confidence: float = 0.5):
    return vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(ensure(HAND_MODEL, model_dir))),
        running_mode=vision.RunningMode.VIDEO, num_hands=2,
        min_hand_detection_confidence=min_confidence, min_hand_presence_confidence=min_confidence,
        min_tracking_confidence=min_confidence,
    ))
