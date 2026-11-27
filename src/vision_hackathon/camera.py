"""Camera capture: rpicam-vid on the Pi, OpenCV (e.g. a MacBook webcam) everywhere else.

On the Pi, frames come from an rpicam-vid subprocess emitting MJPEG on stdout. picamera2 is not
used because its libcamera bindings only exist for the system Python, while the last mediapipe
build that runs on the Pi 4's CPU needs Python 3.12.
"""

import io
import logging
import shutil
import subprocess
import time
from pathlib import Path
from threading import Condition, Thread

import cv2
import numpy as np

log = logging.getLogger(__name__)

SOI, EOI = b"\xff\xd8", b"\xff\xd9"


class FrameBuffer(io.BufferedIOBase):
    """Holds the latest JPEG frame and wakes up readers when a new one lands."""

    def __init__(self):
        self.frame = None
        self.condition = Condition()

    def write(self, buf):
        with self.condition:
            self.frame = buf
            self.condition.notify_all()

    def wait_frame(self, timeout=5.0):
        with self.condition:
            self.condition.wait(timeout)
            return self.frame


def open_camera(source=None, width=1280, height=720, fps=30):
    """rpicam-vid if no source is given and it is installed, otherwise OpenCV on `source`."""
    if source is None and shutil.which("rpicam-vid"):
        return Camera(width, height, fps)
    return OpenCVCamera(0 if source is None else source, width, height, fps)


class Camera:
    """Pi camera via rpicam-vid (hardware-friendly MJPEG passed straight through)."""

    def __init__(self, width=1280, height=720, fps=30, quality=80):
        self.width, self.height = width, height
        self.cmd = [
            "rpicam-vid", "--nopreview", "--timeout", "0", "--codec", "mjpeg",
            "--width", str(width), "--height", str(height),
            "--framerate", str(fps), "--quality", str(quality), "--output", "-",
        ]
        self.buffer = FrameBuffer()
        self.process = None

    def start(self):
        self.process = subprocess.Popen(self.cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        Thread(target=self._read, daemon=True).start()

    def stop(self):
        if self.process:
            self.process.terminate()

    def _read(self):
        data = bytearray()
        while chunk := self.process.stdout.read1(65536):
            data += chunk
            # Emit every complete JPEG in the buffer; keep any partial tail.
            while (start := data.find(SOI)) != -1 and (end := data.find(EOI, start + 2)) != -1:
                self.buffer.write(bytes(data[start:end + 2]))
                del data[:end + 2]

    def frames(self):
        while True:
            frame = self.buffer.wait_frame()
            if frame is not None:
                yield frame

    def capture_rgb(self):
        """Decode the next frame at half resolution as an RGB numpy array."""
        jpeg = self.buffer.wait_frame()
        bgr = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_REDUCED_COLOR_2)
        return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


class OpenCVCamera(Camera):
    """Any OpenCV source: a webcam index (AVFoundation on macOS), a video file or a stream URL.

    Frames are JPEG-encoded so the rest of the app sees the same MJPEG buffer as on the Pi.
    """

    def __init__(self, source=0, width=1280, height=720, fps=30, quality=80):
        self.source = int(source) if str(source).isdigit() else source
        self.capture = cv2.VideoCapture(self.source)
        if not self.capture.isOpened():
            raise RuntimeError(
                f"Could not open camera {source!r}. On macOS, allow camera access for your "
                "terminal in System Settings → Privacy & Security → Camera."
            )
        self.capture.set(cv2.CAP_PROP_FRAME_WIDTH, width)
        self.capture.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
        self.capture.set(cv2.CAP_PROP_FPS, fps)
        # A webcam can take a moment after opening (and after the resolution change) to deliver.
        deadline = time.monotonic() + 3
        while not (result := self.capture.read())[0] and time.monotonic() < deadline:
            time.sleep(0.05)
        ok, frame = result
        if not ok:
            raise RuntimeError(
                f"Camera {source!r} opened but returned no frames for 3 s. Is another app using it?"
            )
        self.height, self.width = frame.shape[:2]
        self.encode_params = [cv2.IMWRITE_JPEG_QUALITY, quality]
        self.buffer = FrameBuffer()
        self.running = False
        log.info("Using OpenCV camera %r at %dx%d", source, self.width, self.height)

    def start(self):
        self.running = True
        Thread(target=self._read, daemon=True).start()

    def stop(self):
        self.running = False

    def _read(self):
        # Video files loop at their own frame rate; live sources run as fast as they deliver.
        is_file = isinstance(self.source, str) and Path(self.source).is_file()
        delay = 1 / (self.capture.get(cv2.CAP_PROP_FPS) or 30) if is_file else 0
        while self.running:
            ok, frame = self.capture.read()
            if not ok:
                if is_file:
                    self.capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
                else:
                    time.sleep(0.05)
                continue
            ok, jpeg = cv2.imencode(".jpg", frame, self.encode_params)
            if ok:
                self.buffer.write(jpeg.tobytes())
            time.sleep(delay)
        self.capture.release()
