"""MacBook lid angle, from the hinge sensor that recent MacBook Pros expose as a HID device.

The window view uses it to line its virtual room up with the keyboard deck. Elsewhere (the Pi,
or a Mac without the sensor) `angle` stays None.
"""

import logging
import time
from threading import Thread

log = logging.getLogger(__name__)

APPLE, LID_PRODUCT = 0x05AC, 0x8104
SENSOR_PAGE, LID_ANGLE_USAGE = 0x20, 0x8A  # HID sensor usage page, orientation: hinge angle


class LidSensor:
    def __init__(self, interval=0.1):
        self.angle = None  # degrees between screen and keyboard deck
        self.interval = interval
        try:
            import hid
        except ImportError:
            return
        paths = [d["path"] for d in hid.enumerate(APPLE, LID_PRODUCT)
                 if d["usage_page"] == SENSOR_PAGE and d["usage"] == LID_ANGLE_USAGE]
        if not paths:
            return
        self.device = hid.device()
        self.device.open_path(paths[0])
        self._poll()
        log.info("Lid angle sensor found: %s°", self.angle)
        Thread(target=self._run, daemon=True).start()

    def _poll(self):
        # Feature report 1: the angle in whole degrees, little-endian after the report id.
        report = self.device.get_feature_report(1, 8)
        if len(report) >= 3:
            self.angle = report[1] | report[2] << 8

    def _run(self):
        while True:
            time.sleep(self.interval)
            try:
                self._poll()
            except OSError:
                log.warning("Lid angle sensor stopped responding")
                self.angle = None
                return
