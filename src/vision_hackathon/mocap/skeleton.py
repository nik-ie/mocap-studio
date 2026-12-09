"""Solves landmark motion onto a humanoid rig of joint rotations.

The rig uses Mixamo-style bone names (Hips, Spine, Spine1, LeftArm, LeftHandIndex1, ...), which
retargeting tools (Blender add-ons, Unity Humanoid, MotionBuilder, Rokoko Retargeting) map
automatically. Its rest pose is a T-pose, Y up, facing +Z, the performer's left on +X, palms
down, with bone lengths measured from the take, so the BVH plays back at the performer's size.

How a rotation is found: for every joint a local frame is built from landmarks — a primary axis
along the bone and a secondary axis that fixes its twist (the elbow's bend for the upper arm, the
knuckle line for the hand, ...). The same function, run on the rest pose's own landmarks, gives
the rest frame, so the joint's global rotation is simply measured · restᵀ, and its BVH (local)
rotation is parentᵀ · global. Running one function on both guarantees the two frames agree on
which axis is which. Where a twist is ill-defined (a straight arm has no bend plane), the
secondary axis blends smoothly over to a fallback that agrees with the bend in the rest pose.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from vision_hackathon.mocap.landmarks import H, P
from vision_hackathon.mocap.process import Motion

# Left hand template in the hand's own frame (metres): c1 wrist→middle knuckle, c2 towards the
# index side, c3 = c1 × c2. Used when the take never saw a hand.
_DEFAULT_HAND = np.array([
    [0, 0, 0],
    [0.025, 0.025, 0.012], [0.050, 0.045, 0.018], [0.072, 0.058, 0.018], [0.095, 0.068, 0.016],
    [0.092, 0.024, 0], [0.132, 0.028, 0], [0.157, 0.030, 0], [0.179, 0.031, 0],
    [0.095, 0, 0], [0.140, 0, 0], [0.168, 0, 0], [0.192, 0, 0],
    [0.088, -0.019, 0], [0.130, -0.022, 0], [0.156, -0.024, 0], [0.179, -0.025, 0],
    [0.079, -0.037, 0], [0.111, -0.042, 0], [0.131, -0.045, 0], [0.151, -0.047, 0],
], dtype=np.float64)

FINGERS = list(H.FINGERS.items())


# ---------------------------------------------------------------------------------------------
# Vector helpers, vectorised over a leading frame axis.

def _norm(v):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.where(n < 1e-9, 1.0, n)


def _perp(v, axis):
    """Component of v orthogonal to unit vector `axis`."""
    return v - np.sum(v * axis, axis=-1, keepdims=True) * axis


def basis(primary, secondary):
    """Rotation matrices (…, 3, 3) whose columns are primary, secondary ⟂ primary, and their cross."""
    e1 = _norm(primary)
    e2 = _norm(_perp(secondary, e1))
    e3 = np.cross(e1, e2)
    return np.stack([e1, e2, e3], axis=-1)


def _blend(bend, fallback, axis):
    """Secondary axis: the bend direction when the joint is bent, else the fallback direction."""
    bend_p = _perp(bend, axis)
    s = np.linalg.norm(bend_p, axis=-1, keepdims=True) / np.maximum(
        np.linalg.norm(bend, axis=-1, keepdims=True), 1e-9)
    w = np.clip((s - 0.08) / 0.22, 0, 1)  # straight below ~5°, fully bent-driven above ~17°
    return w * _norm(bend_p) + (1 - w) * _norm(_perp(fallback, axis))


def nearest_rotation(m):
    u, _, vt = np.linalg.svd(m)
    d = np.sign(np.linalg.det(u @ vt))
    u[..., :, -1] *= d[..., None]
    return u @ vt


def euler_zxy(r):
    """BVH 'Zrotation Xrotation Yrotation' angles in degrees, with R = Rz · Rx · Ry."""
    x = np.arcsin(np.clip(r[..., 2, 1], -1, 1))
    z = np.arctan2(-r[..., 0, 1], r[..., 1, 1])
    y = np.arctan2(-r[..., 2, 0], r[..., 2, 2])
    return np.degrees(np.stack([z, x, y], axis=-1))


def matrix_zxy(angles):
    """Inverse of euler_zxy: (…, 3) degrees [z, x, y] to rotation matrices."""
    z, x, y = np.radians(angles[..., 0]), np.radians(angles[..., 1]), np.radians(angles[..., 2])
    def rot(axis, a):
        c, s = np.cos(a), np.sin(a)
        m = np.zeros(a.shape + (3, 3))
        i, j = [(1, 2), (2, 0), (0, 1)][axis]
        m[..., axis, axis] = 1
        m[..., i, i] = c; m[..., j, j] = c
        m[..., i, j] = -s; m[..., j, i] = s
        return m
    return rot(2, z) @ rot(0, x) @ rot(1, y)


# ---------------------------------------------------------------------------------------------
# Landmark bundle

@dataclass
class Marks:
    """Landmarks for a batch of frames: pose (N, 33, 3) and hands (N, 2, 21, 3), Y-up."""
    pose: np.ndarray
    hands: np.ndarray
    hand_valid: np.ndarray  # (N, 2)

    def p(self, i):
        return self.pose[:, i]

    def mid(self, i, j):
        return (self.pose[:, i] + self.pose[:, j]) / 2

    def hand_axes(self, side):
        """(along, across) for a hand: wrist→knuckles and pinky→index knuckle, from the hand
        model where it was seen, else from the pose model's coarse hand points."""
        k = 0 if side == "Left" else 1
        wr, pinky, index = ((P.L_WRIST, P.L_PINKY, P.L_INDEX) if k == 0
                            else (P.R_WRIST, P.R_PINKY, P.R_INDEX))
        along = (self.p(pinky) + self.p(index)) / 2 - self.p(wr)
        across = self.p(index) - self.p(pinky)
        h = self.hands[:, k]
        ok = self.hand_valid[:, k][:, None]
        along = np.where(ok, h[:, H.MIDDLE_MCP] - h[:, H.WRIST], along)
        across = np.where(ok, h[:, H.INDEX_MCP] - h[:, H.PINKY_MCP], across)
        return along, across


# ---------------------------------------------------------------------------------------------
# Rig

@dataclass
class Joint:
    name: str
    parent: int | None
    offset: np.ndarray                    # rest position relative to the parent, metres
    # Measured frame from landmarks; None to follow the parent; "spine" for halfway between
    # the hips and the chest.
    frame: Callable[[Marks], np.ndarray] | str | None = None
    end: np.ndarray | None = None         # end-site offset for leaf joints
    hand: str | None = None               # "Left"/"Right" for joints driven by the hand model


@dataclass
class Rig:
    joints: list[Joint] = field(default_factory=list)

    def add(self, name, parent, offset, frame=None, end=None, hand=None) -> int:
        self.joints.append(Joint(name, None if parent is None else self.index(parent),
                                 np.asarray(offset, float), frame, None if end is None else
                                 np.asarray(end, float), hand))
        return len(self.joints) - 1

    def index(self, name) -> int:
        return next(i for i, j in enumerate(self.joints) if j.name == name)

    def rest_positions(self) -> np.ndarray:
        pos = np.zeros((len(self.joints), 3))
        for i, j in enumerate(self.joints):
            pos[i] = j.offset if j.parent is None else pos[j.parent] + j.offset
        return pos


@dataclass
class Proportions:
    hip_half: float = 0.1
    shoulder_half: float = 0.18
    torso: float = 0.5
    neck: float = 0.2
    ear_half: float = 0.075
    upper_arm: float = 0.28
    forearm: float = 0.25
    thigh: float = 0.42
    shin: float = 0.4
    foot: float = 0.17
    hands: np.ndarray = field(default_factory=lambda: np.stack([
        _DEFAULT_HAND, _DEFAULT_HAND * [1, 1, -1]]))  # (2, 21, 3) in each hand's own frame

    @property
    def ankle_height(self):
        return 0.4 * self.foot


def measure(motion: Motion) -> Proportions:
    """Median bone lengths over the take, averaged left/right so the rig is symmetric."""
    pr = Proportions()
    pose = motion.pose[motion.pose_valid]
    if len(pose):
        def length(a, b):
            return float(np.nanmedian(np.linalg.norm(pose[:, a] - pose[:, b], axis=-1)))
        mid = lambda a, b: (pose[:, a] + pose[:, b]) / 2
        pr.hip_half = length(P.L_HIP, P.R_HIP) / 2
        pr.shoulder_half = length(P.L_SHOULDER, P.R_SHOULDER) / 2
        pr.torso = float(np.nanmedian(np.linalg.norm(
            mid(P.L_SHOULDER, P.R_SHOULDER) - mid(P.L_HIP, P.R_HIP), axis=-1)))
        pr.neck = float(np.nanmedian(np.linalg.norm(
            mid(P.L_EAR, P.R_EAR) - mid(P.L_SHOULDER, P.R_SHOULDER), axis=-1)))
        pr.ear_half = length(P.L_EAR, P.R_EAR) / 2
        pr.upper_arm = (length(P.L_SHOULDER, P.L_ELBOW) + length(P.R_SHOULDER, P.R_ELBOW)) / 2
        pr.forearm = (length(P.L_ELBOW, P.L_WRIST) + length(P.R_ELBOW, P.R_WRIST)) / 2
        pr.thigh = (length(P.L_HIP, P.L_KNEE) + length(P.R_HIP, P.R_KNEE)) / 2
        pr.shin = (length(P.L_KNEE, P.L_ANKLE) + length(P.R_KNEE, P.R_ANKLE)) / 2
        pr.foot = (length(P.L_ANKLE, P.L_TOE) + length(P.R_ANKLE, P.R_TOE)) / 2

    # Hands: median landmark positions in the hand's own frame, per side; a side never seen
    # mirrors the other, and with neither the template is scaled to the forearm.
    shapes = [None, None]
    for k in range(2):
        h = motion.hands[motion.hand_valid[:, k], k]
        if len(h) >= 3:
            f = basis(h[:, H.MIDDLE_MCP] - h[:, H.WRIST], h[:, H.INDEX_MCP] - h[:, H.PINKY_MCP])
            local = np.einsum("nji,nkj->nki", f, h - h[:, :1])  # fᵀ · (p - wrist)
            shapes[k] = np.median(local, axis=0)
    mirror = np.array([1, 1, -1])
    if shapes[0] is None and shapes[1] is not None:
        shapes[0] = shapes[1] * mirror
    if shapes[1] is None and shapes[0] is not None:
        shapes[1] = shapes[0] * mirror
    if shapes[0] is None:
        scale = pr.forearm / 0.25
        shapes = [_DEFAULT_HAND * scale, _DEFAULT_HAND * mirror * scale]
    pr.hands = np.stack(shapes)
    return pr


def rest_marks(pr: Proportions) -> Marks:
    """Landmarks of the T-pose the rig is built in, with the same layout as tracked landmarks."""
    pose = np.zeros((33, 3))
    hip_y = pr.thigh + pr.shin + pr.ankle_height
    for sign, (hip, knee, ankle, heel, toe) in [
        (1, (P.L_HIP, P.L_KNEE, P.L_ANKLE, P.L_HEEL, P.L_TOE)),
        (-1, (P.R_HIP, P.R_KNEE, P.R_ANKLE, P.R_HEEL, P.R_TOE)),
    ]:
        pose[hip] = [sign * pr.hip_half, hip_y, 0]
        pose[knee] = pose[hip] - [0, pr.thigh, 0]
        pose[ankle] = pose[knee] - [0, pr.shin, 0]
        reach = np.sqrt(max(pr.foot ** 2 - pr.ankle_height ** 2, 1e-4))
        pose[toe] = pose[ankle] + [0, -pr.ankle_height, reach]
        pose[heel] = pose[ankle] + [0, -pr.ankle_height, -0.05]
    sh_y = hip_y + pr.torso
    hands = np.zeros((2, 21, 3))
    for k, (sign, (sh, el, wr, pinky, index, thumb)) in enumerate([
        (1, (P.L_SHOULDER, P.L_ELBOW, P.L_WRIST, P.L_PINKY, P.L_INDEX, P.L_THUMB)),
        (-1, (P.R_SHOULDER, P.R_ELBOW, P.R_WRIST, P.R_PINKY, P.R_INDEX, P.R_THUMB)),
    ]):
        pose[sh] = [sign * pr.shoulder_half, sh_y, 0]
        pose[el] = pose[sh] + [sign * pr.upper_arm, 0, 0]
        pose[wr] = pose[el] + [sign * pr.forearm, 0, 0]
        # Palms down: the hand runs along ±X with its index side forward (+Z).
        frame = basis(np.array([sign, 0.0, 0.0]), np.array([0.0, 0.0, 1.0]))
        shape = pr.hands[k].copy()
        # Straighten the fingers along the hand, keeping their measured lengths.
        for name, chain in FINGERS:
            if name == "Thumb":
                continue
            for a, b in zip(chain, chain[1:]):
                shape[b] = shape[a] + [np.linalg.norm(pr.hands[k][b] - pr.hands[k][a]), 0, 0]
        hands[k] = shape @ frame.T
        pose[pinky] = pose[wr] + hands[k][H.PINKY_MCP]
        pose[index] = pose[wr] + hands[k][H.INDEX_MCP]
        pose[thumb] = pose[wr] + hands[k][4]
    ear_mid = np.array([0, sh_y + pr.neck, 0])
    pose[P.L_EAR] = ear_mid + [pr.ear_half, 0, 0]
    pose[P.R_EAR] = ear_mid - [pr.ear_half, 0, 0]
    pose[P.NOSE] = ear_mid + [0, -0.02, 0.1]
    return Marks(pose[None], hands[None], np.ones((1, 2), bool))


def build_rig(pr: Proportions) -> Rig:
    rest = rest_marks(pr)
    rp, rh = rest.pose[0], rest.hands[0]
    rig = Rig()
    hip_mid = (rp[P.L_HIP] + rp[P.R_HIP]) / 2
    sh_mid = (rp[P.L_SHOULDER] + rp[P.R_SHOULDER]) / 2
    ear_mid = (rp[P.L_EAR] + rp[P.R_EAR]) / 2
    up = lambda m: m.mid(P.L_SHOULDER, P.R_SHOULDER) - m.mid(P.L_HIP, P.R_HIP)

    rig.add("Hips", None, hip_mid, lambda m: basis(m.p(P.L_HIP) - m.p(P.R_HIP), up(m)))
    rig.add("Spine", "Hips", [0, 0.1 * pr.torso, 0], "spine")
    rig.add("Spine1", "Spine", [0, 0.45 * pr.torso, 0],
            lambda m: basis(m.p(P.L_SHOULDER) - m.p(P.R_SHOULDER), up(m)))
    neck_off = sh_mid - (hip_mid + [0, 0.55 * pr.torso, 0])
    ears = lambda m: m.mid(P.L_EAR, P.R_EAR)
    rig.add("Neck", "Spine1", neck_off,
            lambda m: basis(ears(m) - m.mid(P.L_SHOULDER, P.R_SHOULDER), m.p(P.NOSE) - ears(m)))
    rig.add("Head", "Neck", ear_mid - sh_mid,
            lambda m: basis(m.p(P.L_EAR) - m.p(P.R_EAR), m.p(P.NOSE) - ears(m)),
            end=[0, 1.6 * pr.ear_half, 0])

    for side, sign, k, (sh, el, wr) in [
        ("Left", 1, 0, (P.L_SHOULDER, P.L_ELBOW, P.L_WRIST)),
        ("Right", -1, 1, (P.R_SHOULDER, P.R_ELBOW, P.R_WRIST)),
    ]:
        rig.add(f"{side}Shoulder", "Spine1", neck_off)  # follows the chest
        rig.add(f"{side}Arm", f"{side}Shoulder", rp[sh] - sh_mid,
                lambda m, sh=sh, el=el, wr=wr, side=side: basis(
                    m.p(el) - m.p(sh),
                    _blend(m.p(wr) - m.p(el), m.hand_axes(side)[1], _norm(m.p(el) - m.p(sh)))))
        rig.add(f"{side}ForeArm", f"{side}Arm", rp[el] - rp[sh],
                lambda m, el=el, wr=wr, side=side: basis(m.p(wr) - m.p(el), m.hand_axes(side)[1]))
        rig.add(f"{side}Hand", f"{side}ForeArm", rp[wr] - rp[el],
                lambda m, side=side: basis(*m.hand_axes(side)))
        for name, chain in FINGERS:
            parent = f"{side}Hand"
            # Joint n sits on landmark chain[n-1] and points at chain[n]; the hand's rest
            # landmarks are relative to the wrist, i.e. to the Hand joint.
            for n, (a, b) in enumerate(zip(chain, chain[1:]), start=1):
                origin = rh[k][a] - (rh[k][chain[n - 2]] if n > 1 else 0)

                def frame(m, a=a, b=b, k=k, side=side, thumb=name == "Thumb"):
                    h = m.hands[:, k]
                    along, across = m.hand_axes(side)
                    # Fingers curl about an axis across the palm, so the palm normal stays
                    # perpendicular to the curl and fixes their twist; the thumb curls across
                    # the palm, towards the little finger.
                    secondary = across if thumb else np.cross(along, across)
                    return basis(h[:, b] - h[:, a], secondary)

                rig.add(f"{side}Hand{name}{n}", parent, origin, frame,
                        end=rh[k][b] - rh[k][a] if n == 3 else None, hand=side)
                parent = f"{side}Hand{name}{n}"

    for side, (hip, knee, ankle, heel, toe) in [
        ("Left", (P.L_HIP, P.L_KNEE, P.L_ANKLE, P.L_HEEL, P.L_TOE)),
        ("Right", (P.R_HIP, P.R_KNEE, P.R_ANKLE, P.R_HEEL, P.R_TOE)),
    ]:
        fwd = lambda m, heel=heel, toe=toe: m.p(toe) - m.p(heel)
        rig.add(f"{side}UpLeg", "Hips", rp[hip] - hip_mid,
                lambda m, hip=hip, knee=knee, ankle=ankle, fwd=fwd: basis(
                    m.p(knee) - m.p(hip),
                    # Knees bend forward: the knee leads the line from hip to ankle.
                    _blend(m.p(knee) - m.p(ankle), fwd(m), _norm(m.p(knee) - m.p(hip)))))
        rig.add(f"{side}Leg", f"{side}UpLeg", rp[knee] - rp[hip],
                lambda m, knee=knee, ankle=ankle, fwd=fwd: basis(m.p(ankle) - m.p(knee), fwd(m)))
        rig.add(f"{side}Foot", f"{side}Leg", rp[ankle] - rp[knee],
                lambda m, ankle=ankle, heel=heel, toe=toe: basis(
                    m.p(toe) - m.p(ankle), m.p(ankle) - m.p(heel)))
        rig.add(f"{side}ToeBase", f"{side}Foot", rp[toe] - rp[ankle], end=[0, 0, 0.04])
    return rig


# ---------------------------------------------------------------------------------------------
# Solve

@dataclass
class Solved:
    rig: Rig
    fps: float
    root: np.ndarray    # (N, 3) Hips position, metres
    local: np.ndarray   # (N, J, 3, 3) rotation of each joint relative to its parent
    glob: np.ndarray    # (N, J, 3, 3) world rotation of each joint

    def positions(self) -> np.ndarray:
        """(N, J, 3) world joint positions by forward kinematics, metres."""
        n, jn = self.local.shape[:2]
        pos = np.zeros((n, jn, 3))
        for i, j in enumerate(self.rig.joints):
            if j.parent is None:
                pos[:, i] = self.root
            else:
                pos[:, i] = pos[:, j.parent] + self.glob[:, j.parent] @ j.offset
        return pos


def _hold(x: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Fill invalid frames with the nearest valid frame before (or else after) them."""
    if valid.all() or not valid.any():
        return x
    idx = np.where(valid, np.arange(len(valid)), -1)
    np.maximum.accumulate(idx, out=idx)
    first = np.flatnonzero(valid)[0]
    idx[idx < 0] = first
    return x[idx]


def solve(motion: Motion, pr: Proportions | None = None) -> Solved:
    pr = pr or measure(motion)
    rig = build_rig(pr)
    rest = rest_marks(pr)
    if not motion.pose_valid.any():
        raise ValueError("no body was tracked in this take")
    pose = _hold(motion.pose, motion.pose_valid)
    marks = Marks(pose, np.nan_to_num(motion.hands), motion.hand_valid)
    n, jn = motion.n, len(rig.joints)

    glob = np.zeros((n, jn, 3, 3))
    spine = []
    for i, j in enumerate(rig.joints):
        if j.frame == "spine":
            spine.append(i)
            continue
        if j.frame is None:
            glob[:, i] = glob[:, j.parent]
            continue
        measured = j.frame(marks)
        g = measured @ j.frame(rest)[0].T
        if j.hand is not None:
            # Fingers of an unseen hand stay as in the rest pose, relative to the hand.
            k = 0 if j.hand == "Left" else 1
            fallback = glob[:, j.parent]
            g = np.where(motion.hand_valid[:, k, None, None], g, fallback)
        glob[:, i] = g
    for i in spine:
        # For two rotations, the projected average is the geodesic midpoint.
        hips, chest = rig.index("Hips"), rig.index("Spine1")
        glob[:, i] = nearest_rotation(glob[:, hips] + glob[:, chest])

    local = np.zeros_like(glob)
    for i, j in enumerate(rig.joints):
        local[:, i] = glob[:, i] if j.parent is None else (
            np.swapaxes(glob[:, j.parent], -1, -2) @ glob[:, i])
    root = (pose[:, P.L_HIP] + pose[:, P.R_HIP]) / 2
    return Solved(rig, motion.fps, root, local, glob)
