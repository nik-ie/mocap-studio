"""Dense optical flow with a per-pixel Kalman filter over time.

The flow estimator follows "Foundations of Computer Vision" (Torralba, Isola, Freeman),
ch. 48 (https://visionbook.mit.edu/optical_flow.html):

- gradient constraint  u·ℓx + v·ℓy + ℓt = 0, solved in a Gaussian window g by least squares:
      A [u v]ᵀ = -b,   A = Σg [[ℓx², ℓxℓy], [ℓxℓy, ℓy²]],   b = Σg [ℓxℓt, ℓyℓt]
- frames blurred with a 5-tap Gaussian (σ=1), derivative kernel [1, -8, 0, 8, -1]/12,
  derivatives taken on the mean of the two frames so ℓx, ℓy, ℓt are centred at the same time
- coarse-to-fine: a few warp-and-refine iterations per Gaussian pyramid level, upsampling the
  estimate as the initialisation for the next level
- small "slow" prior λ·(u² + v²) (eq. 48.4) so the 2×2 system is always solvable
- reliability (aperture problem): Harris-style score R = det(A) - 0.05·tr(A)², keep R > 2

The book estimates flow for a single frame pair. To get stable motion over time, each pixel's
velocity is tracked with a Kalman filter in information form. The LK normal equations give the
measurement directly: A is (proportional to) the measurement information matrix, so where the
image has 1D structure only the component across the edge is updated, which handles the aperture
problem without a hard threshold.
"""

import cv2
import numpy as np

DERIVATIVE = np.array([1, -8, 0, 8, -1], np.float32) / 12
IDENTITY = np.array([1], np.float32)


def _blur5(img):
    return cv2.GaussianBlur(img, (5, 5), 1)


def _window(img, sigma):
    return cv2.GaussianBlur(img, (0, 0), sigma)


def _grid(h, w):
    return np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))


def harris(a11, a12, a22, k=0.05):
    return a11 * a22 - a12 * a12 - k * (a11 + a22) ** 2


class OpticalFlow:
    """Coarse-to-fine Lucas-Kanade on a Gaussian pyramid."""

    def __init__(self, levels=4, iterations=2, window_sigma=2.0, slow_prior=1.0):
        self.levels = levels
        self.iterations = iterations
        self.window_sigma = window_sigma
        self.slow_prior = slow_prior

    def _pyramid(self, img):
        levels = [_blur5(img)]
        for _ in range(self.levels - 1):
            levels.append(_blur5(cv2.pyrDown(levels[-1])))
        return levels

    def _step(self, i0, i1):
        mean = 0.5 * (i0 + i1)
        lx = cv2.sepFilter2D(mean, -1, DERIVATIVE, IDENTITY)
        ly = cv2.sepFilter2D(mean, -1, IDENTITY, DERIVATIVE)
        lt = i1 - i0
        s = self.window_sigma
        a11, a12, a22 = _window(lx * lx, s), _window(lx * ly, s), _window(ly * ly, s)
        b1, b2 = _window(lx * lt, s), _window(ly * lt, s)
        r11, r22 = a11 + self.slow_prior, a22 + self.slow_prior
        det = r11 * r22 - a12 * a12
        du = -(r22 * b1 - a12 * b2) / det
        dv = -(r11 * b2 - a12 * b1) / det
        return du, dv, (a11, a12, a22)

    def __call__(self, prev, cur):
        """Flow (u, v) in pixels from prev to cur (float32 grey, 0-255), plus A at full res."""
        p0, p1 = self._pyramid(prev), self._pyramid(cur)
        u = v = None
        for i0, i1 in zip(reversed(p0), reversed(p1)):
            h, w = i0.shape
            if u is None:
                u = np.zeros((h, w), np.float32)
                v = np.zeros((h, w), np.float32)
            else:
                u = 2 * cv2.resize(u, (w, h))
                v = 2 * cv2.resize(v, (w, h))
            gx, gy = _grid(h, w)
            for _ in range(self.iterations):
                # Warp the second frame back by the current estimate: ℓ(x+u, y+v, t+1).
                warped = cv2.remap(i1, gx + u, gy + v, cv2.INTER_LINEAR,
                                   borderMode=cv2.BORDER_REPLICATE)
                du, dv, tensor = self._step(i0, warped)
                u += np.clip(du, -2, 2)
                v += np.clip(dv, -2, 2)
        return u, v, tensor


class KalmanFlow:
    """Per-pixel constant-velocity Kalman filter on the flow field, in px/s.

    Predict: the velocity field is advected along itself, decays towards zero with time constant
    `tau` (the "slow" prior again, over time), and gains process noise `q` per second.
    Update: the LK displacement d with information A / noise_var, i.e. velocity d/dt with
    information A·dt² / noise_var.
    """

    def __init__(self, tau=1.0, q=400.0, noise_var=10.0, initial_var=1e4):
        self.tau, self.q, self.noise_var, self.initial_var = tau, q, noise_var, initial_var
        self.reset()

    def reset(self):
        self.x = None

    def update(self, u, v, tensor, dt):
        a11, a12, a22 = tensor
        h, w = u.shape
        if self.x is None:
            self.x = np.zeros((2, h, w), np.float32)
            self.p = np.stack([np.full((h, w), self.initial_var, np.float32),
                               np.zeros((h, w), np.float32),
                               np.full((h, w), self.initial_var, np.float32)])

        # Predict: move each pixel's estimate to where its own velocity carries it.
        gx, gy = _grid(h, w)
        mx, my = gx - self.x[0] * dt, gy - self.x[1] * dt
        x = np.stack([cv2.remap(c, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
                      for c in self.x])
        p11, p12, p22 = (cv2.remap(c, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
                         for c in self.p)
        decay = np.exp(-dt / self.tau)
        x *= decay
        p11 = p11 * decay**2 + self.q * dt
        p12 = p12 * decay**2
        p22 = p22 * decay**2 + self.q * dt

        # Update in information form: Y = P⁻¹, y = Y·x.
        det = p11 * p22 - p12 * p12
        y11, y12, y22 = p22 / det, -p12 / det, p11 / det
        k = dt * dt / self.noise_var
        h11, h12, h22 = a11 * k, a12 * k, a22 * k
        zu, zv = u / dt, v / dt
        i1 = y11 * x[0] + y12 * x[1] + h11 * zu + h12 * zv
        i2 = y12 * x[0] + y22 * x[1] + h12 * zu + h22 * zv
        y11, y12, y22 = y11 + h11, y12 + h12, y22 + h22
        det = y11 * y22 - y12 * y12
        p11, p12, p22 = y22 / det, -y12 / det, y11 / det
        self.x = np.stack([p11 * i1 + p12 * i2, p12 * i1 + p22 * i2])
        self.p = np.stack([p11, p12, p22])
        return self.x[0], self.x[1]
