"""Video checks before import, and replacing a take's motion after a re-track."""

import cv2
import numpy as np

from vision_hackathon import media
from vision_hackathon.library import Library
from vision_hackathon.mocap.landmarks import P


def pose_with_torso(shoulders, hips):
    image = [[0.5, 0.5, 1.0]] * 33
    image[P.L_SHOULDER] = image[P.R_SHOULDER] = [*shoulders, 1.0]
    image[P.L_HIP] = image[P.R_HIP] = [*hips, 1.0]
    return {"image": image}


def test_uprightness():
    assert media.uprightness(pose_with_torso((0.5, 0.3), (0.5, 0.6)), 640, 360) > 0.99
    assert media.uprightness(pose_with_torso((0.5, 0.6), (0.5, 0.3)), 640, 360) < -0.99
    assert abs(media.uprightness(pose_with_torso((0.3, 0.5), (0.6, 0.5)), 640, 360)) < 0.01
    # Measured in pixels: on a tall frame, a small x offset is a big lean.
    lean = media.uprightness(pose_with_torso((0.4, 0.4), (0.6, 0.6)), 360, 640)
    assert 0.8 < lean < 0.9


def test_info_and_frames(tmp_path):
    path = tmp_path / "clip.mp4"
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 25, (320, 180))
    for i in range(50):
        frame = np.zeros((180, 320, 3), np.uint8)
        frame[:, : 6 * i] = 255  # a bar that grows, to tell frames apart
        out.write(frame)
    out.release()
    info = media.info(path)
    assert (info["width"], info["height"], info["frames"]) == (320, 180, 50)
    assert abs(info["duration"] - 2.0) < 0.05
    early, late = media.read_frames(path, [0.2, 1.6])
    assert early.mean() < late.mean()
    assert media.rotate(late, 90).shape[:2] == (320, 180)
    assert media.jpeg(late)[:2] == b"\xff\xd8"


def test_replace_motion_keeps_identity(tmp_path):
    lib = Library(tmp_path)
    frames = [{"t": i / 30, "pose": None, "hands": {"left": None, "right": None}} for i in range(10)]
    meta = lib.add(frames, {"kind": "video", "rotate": 0, "file": "a.mp4"}, "Jump")
    version = lib.version
    new = lib.replace_motion(meta["id"], frames[:5], {"rotate": 90})
    assert (new["id"], new["name"], new["created"]) == (meta["id"], "Jump", meta["created"])
    assert new["frame_count"] == 5
    assert new["source"] == {"kind": "video", "rotate": 90, "file": "a.mp4"}
    assert lib.version > version
    assert Library(tmp_path).meta(meta["id"])["frame_count"] == 5  # persisted
