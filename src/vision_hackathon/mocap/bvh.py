"""Biovision Hierarchy (BVH) writer.

BVH is the de facto interchange format for skeletal motion: Blender (File › Import › Motion
Capture), MotionBuilder, Maya, Houdini, Cascadeur, iClone and most retargeting tools read it.
A HIERARCHY section gives each joint's rest offset from its parent; MOTION gives, per frame, the
root position and every joint's rotation as Euler angles in the channel order listed.

We use the common Y-up convention with the character facing +Z, and ZXY rotation channels
(R = Rz · Rx · Ry), as in the CMU and Mixamo-derived libraries.
"""

from __future__ import annotations

import io

import numpy as np

from vision_hackathon.mocap.skeleton import Solved, euler_zxy

UNITS = {"cm": 100.0, "m": 1.0, "mm": 1000.0, "in": 1 / 0.0254}


def write_bvh(solved: Solved, units: str = "cm") -> str:
    scale = UNITS[units]
    rig = solved.rig
    children = {i: [] for i in range(len(rig.joints))}
    for i, j in enumerate(rig.joints):
        if j.parent is not None:
            children[j.parent].append(i)

    out = io.StringIO()
    fmt = lambda v: " ".join(f"{x * scale:.4f}" for x in v)

    def joint(i, depth):
        j = rig.joints[i]
        pad = "\t" * depth
        if j.parent is None:
            out.write(f"{pad}ROOT {j.name}\n{pad}{{\n")
            out.write(f"{pad}\tOFFSET 0.0000 0.0000 0.0000\n")
            out.write(f"{pad}\tCHANNELS 6 Xposition Yposition Zposition "
                      "Zrotation Xrotation Yrotation\n")
        else:
            out.write(f"{pad}JOINT {j.name}\n{pad}{{\n")
            out.write(f"{pad}\tOFFSET {fmt(j.offset)}\n")
            out.write(f"{pad}\tCHANNELS 3 Zrotation Xrotation Yrotation\n")
        for c in children[i]:
            joint(c, depth + 1)
        if not children[i]:
            end = j.end if j.end is not None else np.array([0, 0.05, 0])
            out.write(f"{pad}\tEnd Site\n{pad}\t{{\n{pad}\t\tOFFSET {fmt(end)}\n{pad}\t}}\n")
        out.write(f"{pad}}}\n")

    out.write("HIERARCHY\n")
    joint(0, 0)

    # MOTION channels follow the order joints appear in HIERARCHY (depth-first).
    order = []
    def walk(i):
        order.append(i)
        for c in children[i]:
            walk(c)
    walk(0)

    angles = euler_zxy(solved.local[:, order])            # (N, J, 3)
    angles = np.degrees(np.unwrap(np.radians(angles), axis=0))  # no ±180° flips between frames
    n = len(solved.root)
    out.write(f"MOTION\nFrames: {n}\nFrame Time: {1 / solved.fps:.6f}\n")
    rows = np.concatenate([solved.root * scale, angles.reshape(n, -1)], axis=1)
    for row in rows:
        out.write(" ".join(f"{x:.4f}" for x in row))
        out.write("\n")
    return out.getvalue()
