"""Capture settings shared by every open page, applied on the server and kept between runs."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from threading import Lock

log = logging.getLogger(__name__)

DEFAULTS = {
    "camera": "auto",     # "auto", a webcam index, a video file/URL, or "none"
    "rotate": 0,          # clockwise degrees applied to the camera image
    "tracking": True,     # run the landmark models on the live camera
    "quality": "full",    # pose model: lite / full / heavy
    "hands": True,        # track fingers
    "min_confidence": 0.5,
    "fov": 65.0,          # camera's horizontal field of view, degrees (for travel and depth)
}


def _validate(key, value):
    if key == "camera":
        return str(value).strip() or "auto"
    if key == "rotate":
        if int(value) not in (0, 90, 180, 270):
            raise ValueError("rotate must be 0, 90, 180 or 270")
        return int(value)
    if key in ("tracking", "hands"):
        return bool(value)
    if key == "quality":
        if value not in ("lite", "full", "heavy"):
            raise ValueError("quality must be lite, full or heavy")
        return value
    if key == "min_confidence":
        return min(max(float(value), 0.1), 0.95)
    if key == "fov":
        return min(max(float(value), 20.0), 170.0)
    raise KeyError(key)


class Settings:
    def __init__(self, path: Path, overrides: dict | None = None):
        self.path = path
        self.lock = Lock()
        self.values = dict(DEFAULTS)
        try:
            stored = json.loads(path.read_text())
            for k, v in stored.items():
                if k in DEFAULTS:
                    self.values[k] = _validate(k, v)
        except FileNotFoundError:
            pass
        except Exception:  # noqa: BLE001 - a bad file shouldn't stop the app
            log.exception("Ignoring unreadable settings file %s", path)
        for k, v in (overrides or {}).items():
            if v is not None:
                self.values[k] = _validate(k, v)
        self.version = 0

    def __getitem__(self, key):
        return self.values[key]

    def snapshot(self) -> dict:
        return dict(self.values)

    def update(self, changes: dict) -> dict:
        """Validate and apply; returns the keys that actually changed."""
        clean = {k: _validate(k, v) for k, v in changes.items()}
        with self.lock:
            changed = {k: v for k, v in clean.items() if self.values[k] != v}
            self.values.update(changed)
            if changed:
                self.version += 1
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.path.write_text(json.dumps(self.values, indent=2))
        return changed
