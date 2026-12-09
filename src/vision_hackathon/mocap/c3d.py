"""C3D writer: 3D marker trajectories in the biomechanics/optical-mocap standard (c3d.org).

C3D is what Vicon, Qualisys, OptiTrack and Motion Analysis systems record, and what Mokka,
Visual3D, OpenSim, MATLAB/Python toolkits (ezc3d, c3d) and MotionBuilder's optical tools read.
It stores points rather than a skeleton, so it carries every tracked landmark exactly, for
analysis or to solve onto a rig elsewhere.

File layout: a 512-byte header block, parameter blocks (groups like POINT and ANALOG holding
typed parameters), then frames of float32 (x, y, z, residual) per point; a residual of -1 marks a
point that wasn't seen. Coordinates are written Z-up in millimetres, the usual lab convention.
"""

from __future__ import annotations

import struct

import numpy as np

from vision_hackathon.mocap.landmarks import HAND_NAMES, POSE_NAMES, P
from vision_hackathon.mocap.process import Motion

BLOCK = 512


def marker_tracks(motion: Motion) -> tuple[list[str], np.ndarray, np.ndarray]:
    """Names, (N, M, 3) world positions in metres (Y-up) and (N, M) validity of every marker.

    Hand landmarks are placed in the world by putting the hand's wrist on the body's wrist.
    """
    names = list(POSE_NAMES)
    tracks = [motion.pose]
    valid = [np.repeat(motion.pose_valid[:, None], len(POSE_NAMES), axis=1)]
    for k, (prefix, wrist) in enumerate([("left_hand", P.L_WRIST), ("right_hand", P.R_WRIST)]):
        hand = motion.hands[:, k]
        tracks.append(hand - hand[:, :1] + motion.pose[:, wrist][:, None])
        ok = motion.hand_valid[:, k] & motion.pose_valid
        valid.append(np.repeat(ok[:, None], len(HAND_NAMES), axis=1))
        names += [f"{prefix}_{n}" for n in HAND_NAMES]
    return names, np.concatenate(tracks, axis=1), np.concatenate(valid, axis=1)


class _Params:
    """Builds the C3D parameter section."""

    def __init__(self):
        self.groups: list[tuple[int, str, str, list[bytes]]] = []

    def group(self, gid: int, name: str, desc: str = ""):
        self.groups.append((gid, name, desc, []))

    def _add(self, name: str, type_code: int, dims: list[int], data: bytes, desc: str):
        gid = self.groups[-1][0]
        rec = bytearray()
        rec += struct.pack("<bb", len(name), gid) + name.encode()
        body = struct.pack("<bB", type_code, len(dims)) + bytes(dims) + data
        body += struct.pack("<B", len(desc)) + desc.encode()
        rec += struct.pack("<h", 2 + len(body)) + body
        self.groups[-1][3].append(bytes(rec))

    def int16(self, name, value, desc=""):
        values = value if isinstance(value, (list, tuple)) else [value]
        dims = [len(values)] if isinstance(value, (list, tuple)) else []
        self._add(name, 2, dims, struct.pack(f"<{len(values)}h", *values), desc)

    def float(self, name, value, desc=""):
        self._add(name, 4, [], struct.pack("<f", value), desc)

    def text(self, name, value: str, desc=""):
        self._add(name, -1, [len(value)], value.encode("ascii", "replace"), desc)

    def texts(self, name, values: list[str], desc=""):
        width = max([len(v) for v in values] + [1])
        data = b"".join(v.encode("ascii", "replace").ljust(width) for v in values)
        self._add(name, -1, [width, len(values)], data, desc)

    def build(self) -> bytes:
        out = bytearray()
        for gid, name, desc, params in self.groups:
            body = struct.pack("<B", len(desc)) + desc.encode()
            out += struct.pack("<bb", len(name), -gid) + name.encode()
            out += struct.pack("<h", 2 + len(body)) + body
            for p in params:
                out += p
        # A final zero-length record ends the section.
        out += struct.pack("<bbh", 0, 0, 0)
        return bytes(out)


def write_c3d(motion: Motion, software: str = "Mocap Studio") -> bytes:
    names, xyz, valid = marker_tracks(motion)
    n, m = len(xyz), len(names)
    # Y-up metres → Z-up millimetres: (x, y, z) → (x, -z, y), still right-handed.
    pts = np.stack([xyz[..., 0], -xyz[..., 2], xyz[..., 1]], axis=-1) * 1000.0
    pts = np.where(valid[..., None], np.nan_to_num(pts), 0.0)
    residual = np.where(valid, 0.0, -1.0)

    # The data start depends on the parameter section's size, which includes DATA_START itself;
    # its size doesn't depend on its value, so build once to measure, then for real.
    def params(data_start: int) -> bytes:
        p = _Params()
        p.group(1, "POINT", "3-D point parameters")
        p.int16("USED", m, "Number of 3-D points")
        p.float("SCALE", -1.0, "Negative: data are floats")
        p.float("RATE", float(motion.fps), "Frames per second")
        p.int16("DATA_START", data_start, "First block of 3-D data")
        p.int16("FRAMES", min(n, 32767), "Number of frames")
        p.texts("LABELS", [s[:32] for s in names], "Point labels")
        p.texts("DESCRIPTIONS", ["MediaPipe landmark"] * m, "Point descriptions")
        p.text("UNITS", "mm", "Distance units")
        p.group(2, "ANALOG", "Analog data parameters")
        p.int16("USED", 0, "Number of analog channels")
        p.float("RATE", 0.0, "Analog samples per second (none)")
        p.float("GEN_SCALE", 1.0, "General scale factor")
        p.group(3, "TRIAL", "Trial parameters")
        p.int16("ACTUAL_START_FIELD", [1, 0], "First frame")
        p.int16("ACTUAL_END_FIELD", [n & 0xFFFF, n >> 16], "Last frame")
        p.group(4, "MANUFACTURER", "Writer")
        p.text("COMPANY", "Mocap Studio")
        p.text("SOFTWARE", software)
        return p.build()

    size = len(params(0)) + 4
    n_blocks = -(-size // BLOCK)
    data_start = 2 + n_blocks
    section = struct.pack("<BBBB", 1, 0x50, n_blocks, 84) + params(data_start)  # 84: Intel
    section = section.ljust(n_blocks * BLOCK, b"\0")

    header = bytearray(BLOCK)
    struct.pack_into("<BBhhhHhfhhf", header, 0,
                     2, 0x50,           # parameters start in block 2
                     m, 0,              # points, analog measurements per frame
                     1, min(n, 65535),  # first and last frame
                     10, -1.0,          # max interpolation gap, scale (negative: float data)
                     data_start, 0,     # data block, analog samples per frame
                     float(motion.fps))

    frames = np.concatenate([pts, residual[..., None]], axis=-1).astype("<f4")
    data = frames.tobytes()
    data = data.ljust(-(-len(data) // BLOCK) * BLOCK, b"\0")
    return bytes(header) + section + data
