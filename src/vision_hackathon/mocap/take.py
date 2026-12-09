"""A take: the raw landmark track of one performance, as recorded live or extracted from a video.

On disk a take is JSON (see `Take.to_json`): one entry per tracked frame with its time in
seconds, the 33 pose landmarks (MediaPipe world coordinates in metres, origin between the hips,
plus normalised image coordinates and visibility) and up to one left and one right hand
(21 world + image landmarks each). Frames are kept exactly as tracked, at whatever rate the
tracker ran; exporters resample them to a fixed rate.

In memory, `TakeArrays` holds the same data as numpy arrays with NaN wherever a body part was not
seen, which is what the processing and export code works on.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from vision_hackathon.mocap.landmarks import N_HAND, N_POSE, SIDES

FORMAT = "mocap-studio-take"
VERSION = 2


@dataclass
class TakeArrays:
    t: np.ndarray            # (N,) seconds from the start of the take
    pose_world: np.ndarray   # (N, 33, 3) metres, MediaPipe axes: x right, y down, z away
    pose_image: np.ndarray   # (N, 33, 3) x, y normalised to the frame; visibility 0..1
    hand_world: np.ndarray   # (N, 2, 21, 3) metres, left then right hand, centred on the hand
    hand_image: np.ndarray   # (N, 2, 21, 2) normalised image coordinates
    aspect: float = 16 / 9   # frame width / height
    meta: dict[str, Any] = field(default_factory=dict)

    @property
    def n(self) -> int:
        return len(self.t)


def frame_from_result(t: float, pose: dict | None, hands: dict) -> dict:
    """The JSON form of one tracked frame. `pose`/`hands` as produced by the tracker."""
    return {"t": round(t, 4), "pose": pose, "hands": {s: hands.get(s) for s in SIDES}}


def arrays_from_frames(frames: list[dict], aspect: float, meta: dict | None = None) -> TakeArrays:
    n = len(frames)
    t = np.array([f["t"] for f in frames], dtype=np.float64)
    pose_world = np.full((n, N_POSE, 3), np.nan)
    pose_image = np.full((n, N_POSE, 3), np.nan)
    hand_world = np.full((n, 2, N_HAND, 3), np.nan)
    hand_image = np.full((n, 2, N_HAND, 2), np.nan)
    for i, f in enumerate(frames):
        if f.get("pose"):
            pose_world[i] = f["pose"]["world"]
            pose_image[i] = f["pose"]["image"]
        for k, side in enumerate(SIDES):
            hand = (f.get("hands") or {}).get(side)
            if hand:
                hand_world[i, k] = hand["world"]
                hand_image[i, k] = hand["image"]
    return TakeArrays(t, pose_world, pose_image, hand_world, hand_image, aspect, meta or {})


def take_document(take_id: str, name: str, created: str, source: dict, frames: list[dict]) -> dict:
    duration = frames[-1]["t"] - frames[0]["t"] if frames else 0.0
    return {
        "format": FORMAT, "version": VERSION, "id": take_id, "name": name, "created": created,
        "duration": round(duration, 3), "frame_count": len(frames), "source": source,
        "frames": frames,
    }


def arrays_from_document(doc: dict) -> TakeArrays:
    if doc.get("format") != FORMAT:
        raise ValueError("not a Mocap Studio take")
    source = doc.get("source", {})
    width, height = source.get("width") or 16, source.get("height") or 9
    return arrays_from_frames(doc["frames"], width / height, source)
