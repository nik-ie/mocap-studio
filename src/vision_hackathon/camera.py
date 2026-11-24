"""Camera capture via an rpicam-vid subprocess emitting MJPEG on stdout.

picamera2 is not used because its libcamera bindings only exist for the system Python,
while the last mediapipe build that runs on the Pi 4's CPU needs Python 3.12.
"""

import io
import subprocess
from threading import Condition, Thread

import cv2
import numpy as np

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


class Camera:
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
