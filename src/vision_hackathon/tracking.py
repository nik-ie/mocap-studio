"""Body and hand landmark tracking on one frame at a time, shared by live capture and video import.

Each frame gives at most one performer: the pose (33 landmarks) and their left and right hands
(21 landmarks each). Hands are matched to the body's wrists, which is more reliable than
MediaPipe's handedness label; the label (which assumes a mirrored selfie image, so is swapped
here) is only used when there is no body to match against.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import mediapipe as mp
import numpy as np

from vision_hackathon import models
from vision_hackathon.mocap.landmarks import P

WRIST_MATCH = 0.12  # max image distance (frame widths) between a hand and the body's wrist


def _pose(result):
    if not result.pose_landmarks:
        return None
    image, world = result.pose_landmarks[0], result.pose_world_landmarks[0]
    return {
        "image": [[round(lm.x, 4), round(lm.y, 4), round(lm.visibility, 3)] for lm in image],
        "world": [[round(lm.x, 4), round(lm.y, 4), round(lm.z, 4)] for lm in world],
    }


def assign_hands(pose: dict | None, hands: list[dict], aspect: float) -> dict:
    """{'left': hand|None, 'right': hand|None} from detected hands with 'image', 'world', 'label'."""
    out = {"left": None, "right": None}
    if pose is not None:
        wrists = {"left": pose["image"][P.L_WRIST], "right": pose["image"][P.R_WRIST]}
        pairs = []
        for i, hand in enumerate(hands):
            hx, hy = hand["image"][0]
            for side, (wx, wy, _) in wrists.items():
                d = np.hypot(hx - wx, (hy - wy) / aspect)
                if d < WRIST_MATCH:
                    pairs.append((d, i, side))
        used = set()
        for _, i, side in sorted(pairs):
            if i not in used and out[side] is None:
                out[side] = hands[i]
                used.add(i)
        return {s: (None if h is None else {"image": h["image"], "world": h["world"]})
                for s, h in out.items()}
    for hand in hands:
        side = "right" if hand["label"] == "Left" else "left"
        if out[side] is None:
            out[side] = {"image": hand["image"], "world": hand["world"]}
    return out


class Landmarkers:
    """Pose and (optionally) hand landmarkers in VIDEO mode, run side by side on each frame."""

    def __init__(self, model_dir: Path, quality: str = "full", hands: bool = True,
                 min_confidence: float = 0.5):
        self.quality, self.hands_enabled = quality, hands
        self.pose = models.pose_landmarker(model_dir, quality, min_confidence)
        self.hands = models.hand_landmarker(model_dir, min_confidence) if hands else None
        self.pool = ThreadPoolExecutor(1) if hands else None
        self.last_ts = -1

    def detect(self, rgb: np.ndarray, ts_ms: int) -> tuple[dict | None, dict]:
        ts_ms = max(int(ts_ms), self.last_ts + 1)  # VIDEO mode needs strictly increasing times
        self.last_ts = ts_ms
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
        # MediaPipe releases the GIL, so the two models run on separate cores.
        future = self.pool.submit(self.hands.detect_for_video, image, ts_ms) if self.hands else None
        pose = _pose(self.pose.detect_for_video(image, ts_ms))
        detected = []
        if future is not None:
            res = future.result()
            for label, lms, world in zip(res.handedness, res.hand_landmarks,
                                         res.hand_world_landmarks):
                detected.append({
                    "label": label[0].category_name,
                    "image": [[round(lm.x, 4), round(lm.y, 4)] for lm in lms],
                    "world": [[round(lm.x, 4), round(lm.y, 4), round(lm.z, 4)] for lm in world],
                })
        h, w = rgb.shape[:2]
        return pose, assign_hands(pose, detected, w / h)

    def close(self):
        self.pose.close()
        if self.hands:
            self.hands.close()
            self.pool.shutdown(wait=False)
