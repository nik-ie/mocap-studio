import numpy as np
import pytest

from vision_hackathon.mocap import export, preview
from vision_hackathon.mocap.bvh import write_bvh
from vision_hackathon.mocap.c3d import write_c3d
from vision_hackathon.mocap.landmarks import H, P
from vision_hackathon.mocap.process import Motion, Options, prepare, resample, solve_root
from vision_hackathon.mocap.skeleton import (Proportions, euler_zxy, matrix_zxy, rest_marks,
                                             solve)
from vision_hackathon.mocap.take import arrays_from_frames, take_document

rng = np.random.default_rng(0)


def rot(axis, deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    m = np.eye(3)
    i, j = [(1, 2), (2, 0), (0, 1)][axis]
    m[i, i] = m[j, j] = c
    m[i, j], m[j, i] = -s, s
    return m


def motion_from(poses, hands, fps=30.0):
    n = len(poses)
    return Motion(fps, np.asarray(poses), np.asarray(hands), np.ones(n, bool), np.ones((n, 2), bool))


def rest():
    m = rest_marks(Proportions())
    return m.pose[0].copy(), m.hands[0].copy()


def test_euler_round_trip():
    angles = rng.uniform([-180, -89, -180], [180, 89, 180], size=(200, 3))
    assert np.allclose(euler_zxy(matrix_zxy(angles)), angles, atol=1e-6)


def test_rest_pose_solves_to_identity():
    pose, hands = rest()
    solved = solve(motion_from([pose], [hands]), Proportions())
    assert np.allclose(solved.local[0], np.eye(3), atol=1e-6)
    # FK reproduces the landmarks the rig was built from.
    pos = solved.positions()[0]
    rig = solved.rig
    assert np.allclose(pos[rig.index("LeftForeArm")], pose[P.L_ELBOW], atol=1e-6)
    assert np.allclose(pos[rig.index("RightFoot")], pose[P.R_ANKLE], atol=1e-6)


def test_body_yaw_and_travel_go_to_the_root():
    pose, hands = rest()
    r = rot(1, 30)
    hip = (pose[P.L_HIP] + pose[P.R_HIP]) / 2
    moved = (pose - hip) @ r.T + hip + [0.5, 0, -1]
    solved = solve(motion_from([moved], [hands @ r.T]), Proportions())
    hips = solved.rig.index("Hips")
    assert np.allclose(solved.local[0, hips], r, atol=1e-6)
    others = np.delete(solved.local[0], hips, axis=0)
    assert np.allclose(others, np.eye(3), atol=1e-6)
    assert np.allclose(solved.root[0], hip + [0.5, 0, -1])


def test_bent_arm_is_reproduced():
    """Arm lowered 70° and elbow bent 90° forward: FK must land elbow and wrist on the marks."""
    pose, hands = rest()
    sh = pose[P.L_SHOULDER].copy()
    lower = rot(2, -70)  # left arm (+X) swings down about Z
    for i in (P.L_ELBOW, P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB):
        pose[i] = sh + lower @ (pose[i] - sh)
    hands[0] = hands[0] @ lower.T
    el = pose[P.L_ELBOW].copy()
    # Bend the elbow so the forearm points forward (+Z).
    fore = pose[P.L_WRIST] - el
    bend = np.cross(fore, [0, 0, 1])
    bend /= np.linalg.norm(bend)
    angle = np.pi / 2
    k = np.array([[0, -bend[2], bend[1]], [bend[2], 0, -bend[0]], [-bend[1], bend[0], 0]])
    rb = np.eye(3) + np.sin(-angle) * k + (1 - np.cos(-angle)) * k @ k  # Rodrigues
    if np.dot(rb @ fore, [0, 0, 1]) < 0:
        rb = rb.T
    for i in (P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB):
        pose[i] = el + rb @ (pose[i] - el)
    hands[0] = hands[0] @ rb.T

    solved = solve(motion_from([pose], [hands]), Proportions())
    pos, rig = solved.positions()[0], solved.rig
    assert np.allclose(pos[rig.index("LeftForeArm")], pose[P.L_ELBOW], atol=1e-6)
    assert np.allclose(pos[rig.index("LeftHand")], pose[P.L_WRIST], atol=1e-6)
    # The hand keeps its shape: fingertip lands where the rotated hand says.
    tip = pos[rig.index("LeftHandIndex3")]
    expected = pose[P.L_WRIST] + hands[0][H.FINGERS["Index"][2]]
    assert np.allclose(tip, expected, atol=1e-6)


def test_curled_finger():
    pose, hands = rest()
    a, b, c, d = H.FINGERS["Index"]
    hinge = hands[0][b].copy()
    r = rot(2, -60)  # left hand along +X; curl the finger downwards about the knuckle line
    for i in (c, d):
        hands[0][i] = hinge + r @ (hands[0][i] - hinge)
    solved = solve(motion_from([pose], [hands]), Proportions())
    j = solved.rig.index("LeftHandIndex2")
    assert np.allclose(solved.local[0, j], r, atol=1e-6)


def test_solve_root_recovers_translation():
    pose, _ = rest()
    world = (pose - pose[[P.L_HIP, P.R_HIP]].mean(0)) * [1, -1, -1]  # MediaPipe axes
    t = np.array([0.3, -0.1, 3.2])
    fov, aspect = 70.0, 16 / 9
    f = 0.5 / np.tan(np.radians(fov) / 2)
    cam = world + t
    image = np.stack([0.5 + f * cam[:, 0] / cam[:, 2],
                      0.5 + aspect * f * cam[:, 1] / cam[:, 2], np.ones(len(cam))], 1)
    assert np.allclose(solve_root(world, image, aspect, fov), t, atol=1e-6)


def test_resample_interpolates_short_gaps_only():
    t = np.array([0, 0.1, 0.2, 1.5, 1.6])
    v = t[:, None] * 10
    valid = np.ones(5, bool)
    times = np.arange(0, 1.61, 0.05)
    out, ok = resample(t, v, valid, times, max_gap=0.5)
    assert ok[times <= 0.2 + 1e-9].all() and np.allclose(out[ok][:, 0], times[ok] * 10)
    assert not ok[(times > 0.25) & (times < 1.45)].any()


def synthetic_take(n=40):
    """A walking-ish take in the MediaPipe document format, projected with a known camera."""
    pose, hands = rest()
    frames = []
    fov, aspect = 65.0, 16 / 9
    f = 0.5 / np.tan(np.radians(fov) / 2)
    for i in range(n):
        r = rot(1, 20 * np.sin(i / 8))
        hip = pose[[P.L_HIP, P.R_HIP]].mean(0)
        p = (pose - hip) @ r.T
        world = p * [1, -1, -1] + rng.normal(0, 0.003, p.shape)
        cam = world + [0.1 * np.sin(i / 10), 0, 3 + i * 0.01]
        img = np.stack([0.5 + f * cam[:, 0] / cam[:, 2],
                        0.5 + aspect * f * cam[:, 1] / cam[:, 2], np.full(33, 0.99)], 1)
        hs = {}
        for k, side in enumerate(("left", "right")):
            hw = (hands[k] @ r.T) * [1, -1, -1]
            hs[side] = {"world": hw.tolist(), "image": np.full((21, 2), 0.5).tolist()}
        if 10 <= i <= 30:  # a gap longer than max_gap
            hs["left"] = None
        frames.append({"t": i / 24, "pose": {"world": world.tolist(), "image": img.tolist()},
                       "hands": hs})
    doc = take_document("t1", "Test", "2026-01-01", {"width": 1600, "height": 900}, frames)
    return arrays_from_frames(frames, aspect), doc


def test_bvh_export_is_well_formed():
    take, doc = synthetic_take()
    text = export(take, doc, "bvh", {"fps": 30, "units": "cm"}).decode()
    head, motion = text.split("MOTION\n")
    channels = sum(int(line.split()[1]) for line in head.splitlines() if "CHANNELS" in line)
    lines = motion.strip().splitlines()
    n = int(lines[0].split(":")[1])
    assert lines[1].startswith("Frame Time: 0.0333")
    assert len(lines) == n + 2 and n == int(39 / 24 * 30) + 1
    assert all(len(line.split()) == channels for line in lines[2:])
    assert head.count("{") == head.count("}")
    assert np.isfinite(np.array(lines[2].split(), float)).all()


def test_preview_matches_bvh_skeleton():
    take, _ = synthetic_take()
    pv = preview(take, {"fps": 30, "root_mode": "full"})
    assert pv["joints"][0] == "Hips" and len(pv["frames"][0]) == 3 * len(pv["joints"])
    frames = np.array(pv["frames"]).reshape(len(pv["frames"]), -1, 3)
    # Feet on the floor and the take starting over the origin.
    assert abs(np.percentile(frames[:, :, 1].min(axis=1), 5)) < 0.05
    assert np.allclose(frames[0, 0, [0, 2]], 0, atol=0.01)
    # Travel in depth recovered: the camera moved the subject 0.39 m further away.
    assert frames[-1, 0, 2] < -0.3


def test_c3d_is_readable():
    c3d = pytest.importorskip("c3d")
    import io
    take, doc = synthetic_take()
    data = export(take, doc, "c3d", {"fps": 30})
    reader = c3d.Reader(io.BytesIO(data))
    assert reader.point_used == 33 + 42
    assert abs(reader.point_rate - 30) < 1e-6
    labels = [s.strip() for s in reader.point_labels]
    assert labels[0] == "nose" and labels[-1] == "right_hand_pinky_tip"
    frames = list(reader.read_frames())
    assert len(frames) == reader.last_frame - reader.first_frame + 1
    _, points, _ = frames[0]
    # Z-up millimetres: the nose is ~1.6 m up.
    assert 1300 < points[0, 2] < 2000
    # The left hand was gone for frames 10-30: mid-gap its markers are flagged invalid.
    mid = int(round(20 / 24 * 30))
    assert (frames[mid][1][33:54, 3] == -1).all()
    assert (frames[mid][1][54:, 3] == 0).all()
