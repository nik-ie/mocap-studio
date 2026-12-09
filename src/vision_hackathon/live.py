"""Live tracking of the camera, and recording of takes from it.

A background thread tracks every frame it can and publishes the latest result; while recording,
each tracked frame is also appended to the take. Recording happens here rather than in the
browser so a take holds every tracked frame, whichever pages are open, and can be started from
any of them (or a controller connected to any of them).
"""

from __future__ import annotations

import logging
import time
from pathlib import Path
from threading import Condition, Thread

import cv2
import numpy as np

from vision_hackathon.camera import CameraManager
from vision_hackathon.mocap.process import solve_root
from vision_hackathon.mocap.take import frame_from_result
from vision_hackathon.settings import Settings
from vision_hackathon.tracking import Landmarkers

log = logging.getLogger(__name__)

ROTATIONS = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
MAX_RECORD_SECONDS = 30 * 60


def rotate(frame, degrees):
    return cv2.rotate(frame, ROTATIONS[degrees]) if degrees in ROTATIONS else frame


class LiveTracker:
    def __init__(self, cameras: CameraManager, settings: Settings, model_dir: Path):
        self.cameras, self.settings, self.model_dir = cameras, settings, model_dir
        self.condition = Condition()
        self.latest: dict | None = None
        self.fps = 0.0
        self.paused = 0           # > 0 while a video import has the CPU
        self.status = "starting"  # starting / loading / tracking / idle / no-camera / paused / error
        self.recording: list | None = None
        self.record_start = 0.0
        self.record_meta: dict = {}
        self.seq = 0
        self._landmarkers: Landmarkers | None = None
        self._config = None

    def start(self):
        Thread(target=self._run, daemon=True, name="live-tracker").start()

    # -- recording -------------------------------------------------------------------------

    def start_recording(self):
        with self.condition:
            if self.recording is not None:
                return False
            self.recording = []
            self.record_start = time.monotonic()
            s = self.settings
            self.record_meta = {"kind": "live", "fov": s["fov"], "rotate": s["rotate"],
                                "quality": s["quality"], "hands": s["hands"],
                                "camera": self.cameras.source}
            return True

    def stop_recording(self) -> tuple[list, dict] | None:
        with self.condition:
            if self.recording is None:
                return None
            frames, meta = self.recording, self.record_meta
            self.recording = None
        if frames:
            meta["fps"] = round((len(frames) - 1) / max(frames[-1]["t"] - frames[0]["t"], 1e-6), 2)
            # Times start at the first tracked frame.
            t0 = frames[0]["t"]
            for f in frames:
                f["t"] = round(f["t"] - t0, 4)
        return frames, meta

    def recording_state(self) -> dict | None:
        rec = self.recording
        if rec is None:
            return None
        return {"elapsed": round(time.monotonic() - self.record_start, 2), "frames": len(rec)}

    # -- tracking loop ---------------------------------------------------------------------

    def _ensure_landmarkers(self) -> Landmarkers:
        s = self.settings
        config = (s["quality"], s["hands"], s["min_confidence"])
        if self._config != config:
            self.status = "loading"
            if self._landmarkers:
                self._landmarkers.close()
            self._landmarkers = None
            self._landmarkers = Landmarkers(self.model_dir, *config)
            self._config = config
        return self._landmarkers

    def _publish(self, frame: dict | None):
        with self.condition:
            self.seq += 1
            self.latest = frame
            self.condition.notify_all()

    def wait(self, after_seq: int, timeout=1.0):
        """Block until a frame newer than `after_seq` is published; returns (seq, frame)."""
        with self.condition:
            self.condition.wait_for(lambda: self.seq != after_seq, timeout)
            return self.seq, self.latest

    def _run(self):
        last = time.monotonic()
        while True:
            try:
                if self.paused:
                    self.status = "paused"
                elif not self.settings["tracking"]:
                    self.status = "idle"
                elif self.cameras.camera is None:
                    self.status = "no-camera"
                else:
                    self._track_one()
                    now = time.monotonic()
                    dt = now - last
                    last = now
                    self.fps = 0.8 * self.fps + 0.2 / max(dt, 1e-3) if self.fps else 1 / max(dt, 1e-3)
                    continue
                self.fps = 0.0
                self._publish(None)
                time.sleep(0.2)
                last = time.monotonic()
            except Exception:
                log.exception("Live tracking failed")
                self.status = "error"
                self._config = None  # rebuild the models on the next try
                time.sleep(1)

    def _track_one(self):
        landmarkers = self._ensure_landmarkers()
        rgb = self.cameras.capture_rgb()
        if rgb is None:
            return
        rgb = rotate(rgb, self.settings["rotate"])
        now = time.monotonic()
        pose, hands = landmarkers.detect(rgb, int(now * 1000))
        self.status = "tracking"
        h, w = rgb.shape[:2]
        root = None
        if pose:
            r = solve_root(np.asarray(pose["world"]), np.asarray(pose["image"]), w / h,
                           self.settings["fov"])
            root = None if r[0] != r[0] else [round(float(x), 3) for x in r]
        frame = {"pose": pose, "hands": hands, "root": root, "aspect": w / h}
        with self.condition:
            # Past the length limit a take stops growing; it's still saved when stopped.
            if self.recording is not None and now - self.record_start <= MAX_RECORD_SECONDS:
                if not self.recording:
                    self.record_meta.update(width=w, height=h)
                self.recording.append(frame_from_result(now - self.record_start, pose, hands))
        self._publish(frame)
