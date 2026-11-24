"""Hardware MJPEG capture from the Pi camera via picamera2."""

import io
from threading import Condition

from picamera2 import Picamera2
from picamera2.encoders import MJPEGEncoder
from picamera2.outputs import FileOutput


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
    def __init__(self, width=1280, height=720, fps=30):
        self.picam2 = Picamera2()
        config = self.picam2.create_video_configuration(
            main={"size": (width, height)},
            controls={"FrameRate": fps},
        )
        self.picam2.configure(config)
        self.buffer = FrameBuffer()

    def start(self):
        self.picam2.start_recording(MJPEGEncoder(), FileOutput(self.buffer))

    def stop(self):
        self.picam2.stop_recording()

    def frames(self):
        while True:
            frame = self.buffer.wait_frame()
            if frame is not None:
                yield frame
