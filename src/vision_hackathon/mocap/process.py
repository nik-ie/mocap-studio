"""Turns a raw take into clean, evenly sampled motion in a Y-up world, ready for export.

Steps:
1. Resample every track to a fixed frame rate (live tracking runs at an uneven rate), filling
   short gaps by interpolation; parts unseen for longer than `max_gap` stay NaN.
2. Recover where the performer is in the room. MediaPipe's world landmarks are centred on the
   hips, so they carry no travel. Knowing the camera's field of view, the hip offset that makes
   the world landmarks project onto the image landmarks is a small linear least-squares problem
   per frame (u·(Z+tz) = f·(X+tx), the same for v and Y).
3. Smooth with a zero-phase Gaussian (no lag, unlike a live filter), more strongly for travel,
   whose depth component is the least certain.
4. Convert to a Y-up, right-handed world (the performer faces +Z, their left is +X) with the floor
   at y = 0, and the take starting over the origin.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from vision_hackathon.mocap.landmarks import P
from vision_hackathon.mocap.take import TakeArrays

FEET = [P.L_ANKLE, P.R_ANKLE, P.L_HEEL, P.R_HEEL, P.L_TOE, P.R_TOE]
ROOT_MODES = ("full", "grounded", "in_place")


@dataclass
class Options:
    fps: float = 30.0
    smoothing: float = 0.04      # Gaussian sigma in seconds for joints; 0 disables
    root_smoothing: float = 0.12  # sigma in seconds for travel
    root_mode: str = "grounded"  # full: camera-solved height; grounded: feet kept on the floor;
                                 # in_place: no travel at all
    fov: float = 65.0            # camera's horizontal field of view in degrees
    max_gap: float = 0.5         # seconds a body part may go unseen and still be interpolated
    min_visibility: float = 0.5  # landmarks less visible than this don't steer the travel solve

    @classmethod
    def from_dict(cls, d: dict) -> "Options":
        o = cls()
        for k, cast in [("fps", float), ("smoothing", float), ("root_smoothing", float),
                        ("fov", float), ("max_gap", float), ("root_mode", str)]:
            if d.get(k) is not None:
                setattr(o, k, cast(d[k]))
        if o.root_mode not in ROOT_MODES:
            raise ValueError(f"root_mode must be one of {ROOT_MODES}")
        if not 1 <= o.fps <= 240:
            raise ValueError("fps must be between 1 and 240")
        return o


@dataclass
class Motion:
    """Evenly sampled motion in the Y-up world. NaN marks parts that could not be recovered."""
    fps: float
    pose: np.ndarray        # (N, 33, 3) world positions, metres
    hands: np.ndarray       # (N, 2, 21, 3) hand shape: positions relative to the hand, metres
    pose_valid: np.ndarray  # (N,) bool
    hand_valid: np.ndarray  # (N, 2) bool

    @property
    def n(self) -> int:
        return len(self.pose)


def to_y_up(p: np.ndarray) -> np.ndarray:
    """MediaPipe/camera axes (x right, y down, z away) to Y-up facing the camera."""
    return p * np.array([1.0, -1.0, -1.0])


def solve_root(world: np.ndarray, image: np.ndarray, aspect: float, fov: float,
               min_visibility: float = 0.5) -> np.ndarray:
    """Camera-space position (x right, y down, z forward; metres) of the world landmarks' origin.

    world: (33, 3) metric landmarks around the hips; image: (33, 3) normalised x, y, visibility.
    Returns NaN if too few landmarks are visible.
    """
    f = 0.5 / np.tan(np.radians(fov) / 2)  # focal length in frame widths
    vis = image[:, 2]
    use = vis >= min_visibility
    if use.sum() < 6:
        return np.full(3, np.nan)
    X, Y, Z = world[use].T
    u = image[use, 0] - 0.5
    v = (image[use, 1] - 0.5) / aspect
    w = vis[use]
    zeros = np.zeros_like(u)
    a = np.concatenate([np.stack([np.full_like(u, f), zeros, -u], 1),
                        np.stack([zeros, np.full_like(v, f), -v], 1)])
    b = np.concatenate([u * Z - f * X, v * Z - f * Y])
    ww = np.concatenate([w, w])[:, None]
    t, *_ = np.linalg.lstsq(a * ww, b * ww[:, 0], rcond=None)
    return t if t[2] > 0.2 else np.full(3, np.nan)


def resample(t: np.ndarray, values: np.ndarray, valid: np.ndarray, times: np.ndarray,
             max_gap: float) -> tuple[np.ndarray, np.ndarray]:
    """Linearly resample `values` (N, ...) at `times`, using only frames where `valid`.

    Returns (resampled, valid_out); outputs further than max_gap/2 from any sample on both sides
    (i.e. inside a long gap) or outside the sampled span are marked invalid and NaN.
    """
    out_shape = (len(times),) + values.shape[1:]
    if valid.sum() == 0:
        return np.full(out_shape, np.nan), np.zeros(len(times), bool)
    tv = t[valid]
    flat = values[valid].reshape(len(tv), -1)
    if len(tv) == 1:
        res = np.repeat(flat, len(times), axis=0)
    else:
        res = np.stack([np.interp(times, tv, flat[:, j]) for j in range(flat.shape[1])], axis=1)
    # Distance to the nearest real sample before and after each output time.
    after = np.searchsorted(tv, times)
    prev_t = tv[np.clip(after - 1, 0, len(tv) - 1)]
    next_t = tv[np.clip(after, 0, len(tv) - 1)]
    exact = np.isclose(prev_t, times) | np.isclose(next_t, times)
    inside = (times >= tv[0] - 1e-9) & (times <= tv[-1] + 1e-9)
    ok = inside & (exact | (next_t - prev_t <= max_gap))
    res[~ok] = np.nan
    return res.reshape(out_shape), ok


def gaussian_smooth(x: np.ndarray, valid: np.ndarray, sigma_frames: float) -> np.ndarray:
    """Zero-phase Gaussian smoothing along axis 0 that ignores (and keeps) invalid frames."""
    if sigma_frames <= 0.3 or len(x) < 3:
        return x
    r = int(np.ceil(3 * sigma_frames))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma_frames) ** 2)
    flat = np.where(valid.reshape(-1, *[1] * (x.ndim - 1)), x, 0.0).reshape(len(x), -1)
    w = valid.astype(np.float64)
    n = len(x)
    acc, wacc = np.zeros_like(flat), np.zeros(n)
    for i, kk in enumerate(k):
        s = i - r  # output[j] += k * input[j + s]
        lo, hi = max(0, -s), min(n, n - s)
        acc[lo:hi] += kk * flat[lo + s:hi + s]
        wacc[lo:hi] += kk * w[lo + s:hi + s]
    with np.errstate(invalid="ignore", divide="ignore"):
        out = acc / wacc[:, None]
    out[~valid] = np.nan
    return out.reshape(x.shape)


def prepare(take: TakeArrays, opts: Options) -> Motion:
    if take.n == 0:
        raise ValueError("the take has no frames")
    t = take.t - take.t[0]
    duration = t[-1]
    times = np.arange(0, duration + 1e-9, 1 / opts.fps) if duration > 0 else np.zeros(1)

    pose_seen = ~np.isnan(take.pose_world).any(axis=(1, 2))
    roots = np.full((take.n, 3), np.nan)
    for i in np.flatnonzero(pose_seen):
        roots[i] = solve_root(take.pose_world[i], take.pose_image[i], take.aspect, opts.fov,
                              opts.min_visibility)
    root_seen = ~np.isnan(roots).any(axis=1)

    pose, pose_valid = resample(t, take.pose_world, pose_seen, times, opts.max_gap)
    root, root_valid = resample(t, roots, root_seen, times, opts.max_gap)
    hands = np.full((len(times), 2, 21, 3), np.nan)
    hand_valid = np.zeros((len(times), 2), bool)
    for k in range(2):
        seen = ~np.isnan(take.hand_world[:, k]).any(axis=(1, 2))
        hands[:, k], hand_valid[:, k] = resample(t, take.hand_world[:, k], seen, times, opts.max_gap)

    sigma = opts.smoothing * opts.fps
    pose = gaussian_smooth(pose, pose_valid, sigma)
    for k in range(2):
        hands[:, k] = gaussian_smooth(hands[:, k], hand_valid[:, k], sigma)
    root = gaussian_smooth(root, root_valid, max(opts.root_smoothing, opts.smoothing) * opts.fps)
    # Where travel could not be solved but the pose is known, hold the nearest solved position.
    root = _fill_nearest(root, root_valid)
    if np.isnan(root).all():
        root = np.tile([0.0, 0.0, 3.0], (len(times), 1))

    pose = to_y_up(pose)
    root = to_y_up(root)
    hands = to_y_up(hands)

    # Feet relative to the hips, to ground the performer.
    foot_low = np.nanmin(pose[:, FEET, 1], axis=1) if pose_valid.any() else np.zeros(len(times))
    if opts.root_mode == "full":
        world = pose + root[:, None, :]
        floor = np.nanpercentile(np.nanmin(world[:, FEET, 1], axis=1), 5) if pose_valid.any() else 0
        root[:, 1] -= floor
    else:
        root[:, 1] = -foot_low
    if opts.root_mode == "in_place":
        root[:, [0, 2]] = 0.0
    else:
        start = root[np.flatnonzero(pose_valid)[0] if pose_valid.any() else 0]
        root[:, [0, 2]] -= start[[0, 2]]

    pose = pose + root[:, None, :]
    pose[~pose_valid] = np.nan
    return Motion(opts.fps, pose, hands, pose_valid, hand_valid)


def _fill_nearest(x: np.ndarray, valid: np.ndarray) -> np.ndarray:
    if valid.all() or not valid.any():
        return x
    idx = np.flatnonzero(valid)
    nearest = idx[np.clip(np.searchsorted(idx, np.arange(len(x))), 0, len(idx) - 1)]
    before = idx[np.clip(np.searchsorted(idx, np.arange(len(x))) - 1, 0, len(idx) - 1)]
    pick = np.where(np.abs(before - np.arange(len(x))) < np.abs(nearest - np.arange(len(x))),
                    before, nearest)
    out = x.copy()
    out[~valid] = x[pick[~valid]]
    return out
