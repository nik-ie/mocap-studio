"""Motion capture core: takes, clean-up, skeleton solving and export to standard formats."""

from __future__ import annotations

import json

import numpy as np

from vision_hackathon.mocap.bvh import UNITS, write_bvh
from vision_hackathon.mocap.c3d import write_c3d
from vision_hackathon.mocap.process import Options, prepare
from vision_hackathon.mocap.skeleton import solve
from vision_hackathon.mocap.take import TakeArrays

FORMATS = {
    "bvh": ("application/octet-stream", "bvh"),
    "c3d": ("application/octet-stream", "c3d"),
    "json": ("application/json", "json"),
}


def export(take: TakeArrays, document: dict, fmt: str, options: dict) -> bytes:
    """The take in `fmt`: bvh (skeleton), c3d (markers) or json (the take as recorded)."""
    if fmt == "json":
        return json.dumps(document).encode()
    opts = Options.from_dict(options)
    motion = prepare(take, opts)
    if fmt == "c3d":
        return write_c3d(motion)
    if fmt == "bvh":
        units = options.get("units", "cm")
        if units not in UNITS:
            raise ValueError(f"units must be one of {list(UNITS)}")
        return write_bvh(solve(motion), units).encode()
    raise ValueError(f"unknown format {fmt!r}")


def preview(take: TakeArrays, options: dict) -> dict:
    """The solved skeleton as joint positions per frame, exactly as BVH export would pose it,
    for playback in the browser."""
    opts = Options.from_dict(options)
    solved = solve(prepare(take, opts))
    pos = solved.positions()
    rig = solved.rig
    return {
        "fps": opts.fps,
        "joints": [j.name for j in rig.joints],
        "parents": [-1 if j.parent is None else j.parent for j in rig.joints],
        "frames": np.round(pos, 4).reshape(len(pos), -1).tolist(),
    }
