"""Looking at a video before (or after) it's tracked: its properties, single frames at any
rotation, a quick pose check on one frame, and a guess at which way up it should be.

OpenCV already applies a phone video's orientation tag when decoding, so the frames here (and
in the importer) are as the phone meant them to be seen; the rotation chosen by the user or
suggested by `suggest_rotation` is applied on top, for clips filmed with the tag missing or
wrong, or with the phone on its side.
"""

from __future__ import annotations

from pathlib import Path
from threading import Lock

import cv2
import mediapipe as mp
import numpy as np

from vision_hackathon import models
from vision_hackathon.live import rotate
from vision_hackathon.mocap.landmarks import P

MAX_WIDTH = 1280      # frames are scaled down to this before tracking; the models work at 256 px
PREVIEW_WIDTH = 960   # preview stills
ROTATIONS = (0, 90, 180, 270)
SAMPLES = 7           # frames looked at to suggest a rotation


def info(path: Path) -> dict:
    cap = cv2.VideoCapture(str(path))
    try:
        ok, frame = cap.read() if cap.isOpened() else (False, None)
        if not ok:
            raise ValueError("couldn't read it as a video")
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        if not 1 <= fps <= 1000:
            fps = 30.0
        frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
        h, w = frame.shape[:2]
        return {"width": w, "height": h, "fps": round(fps, 3), "frames": frames,
                "duration": round(frames / fps, 3) if frames else 0.0}
    finally:
        cap.release()


def scale_down(bgr: np.ndarray, max_width: int = MAX_WIDTH) -> np.ndarray:
    h, w = bgr.shape[:2]
    if w <= max_width:
        return bgr
    return cv2.resize(bgr, (max_width, round(h * max_width / w)), interpolation=cv2.INTER_AREA)


def read_frames(path: Path, times: list[float], max_width: int = MAX_WIDTH) -> list[np.ndarray]:
    """RGB frames at the given times (seconds), unrotated; a time past the end gives the first frame."""
    cap = cv2.VideoCapture(str(path))
    out = []
    try:
        for t in times:
            cap.set(cv2.CAP_PROP_POS_MSEC, max(t, 0) * 1000)
            ok, bgr = cap.read()
            if not ok:
                # Seeking past the end (or a bad frame count): fall back to the start.
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ok, bgr = cap.read()
                if not ok:
                    raise ValueError("couldn't read a frame from the video")
            out.append(cv2.cvtColor(scale_down(bgr, max_width), cv2.COLOR_BGR2RGB))
    finally:
        cap.release()
    return out


def jpeg(rgb: np.ndarray, quality: int = 82) -> bytes:
    ok, buf = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR),
                           [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("couldn't encode the frame")
    return buf.tobytes()


def uprightness(pose: dict, width: int, height: int) -> float:
    """How upright the torso stands in the image: 1 with shoulders straight above hips, 0 lying
    sideways, -1 upside down. Measured in pixels, so the frame's aspect doesn't skew it."""
    img = np.asarray(pose["image"], dtype=float)
    shoulders = (img[P.L_SHOULDER, :2] + img[P.R_SHOULDER, :2]) / 2
    hips = (img[P.L_HIP, :2] + img[P.R_HIP, :2]) / 2
    up = (shoulders - hips) * (width, height)
    norm = np.hypot(*up)
    return float(-up[1] / norm) if norm > 1e-6 else 0.0


class Inspector:
    """A pose landmarker for single stills, shared by the preview requests."""

    def __init__(self, model_dir: Path, quality: str = "full"):
        self.model_dir, self.quality = model_dir, quality
        self._landmarker = None
        self._lock = Lock()

    def pose(self, rgb: np.ndarray) -> dict | None:
        from vision_hackathon.tracking import _pose
        with self._lock:
            if self._landmarker is None:
                self._landmarker = models.pose_landmarker(self.model_dir, self.quality,
                                                          mode="image")
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            return _pose(self._landmarker.detect(image))

    def look(self, path: Path, t: float, degrees: int) -> tuple[np.ndarray, dict | None]:
        """The frame at `t`, rotated, and the pose found in it."""
        rgb = rotate(read_frames(path, [t], PREVIEW_WIDTH)[0], degrees)
        return rgb, self.pose(rgb)

    def suggest_rotation(self, path: Path, duration: float) -> dict:
        """Which rotation shows the performer upright, judged over a handful of frames spread
        through the clip. Each rotation scores the average uprightness of the body found in
        it (0 for frames with no body); the best wins if it's clearly upright."""
        times = [duration * (i + 0.5) / SAMPLES for i in range(SAMPLES)] if duration else [0.0]
        frames = read_frames(path, times, 640)
        scores, found = {}, {}
        for degrees in ROTATIONS:
            total, seen = 0.0, 0
            for rgb in frames:
                img = rotate(rgb, degrees)
                pose = self.pose(img)
                if pose is None:
                    continue
                seen += 1
                total += max(uprightness(pose, img.shape[1], img.shape[0]), 0.0)
            scores[degrees] = round(total / len(frames), 3)
            found[degrees] = seen
        best = max(ROTATIONS, key=lambda d: (scores[d], d == 0))
        runner_up = max(s for d, s in scores.items() if d != best)
        confident = scores[best] >= 0.5 and scores[best] - runner_up >= 0.2
        return {
            "rotate": best if scores[best] >= 0.3 else None,
            "confident": confident,
            "scores": {str(d): s for d, s in scores.items()},
            "found": {str(d): n for d, n in found.items()},
            "samples": len(frames),
        }

    def close(self):
        with self._lock:
            if self._landmarker is not None:
                self._landmarker.close()
                self._landmarker = None
