"""The take library on disk: one folder per take holding take.json and, for imports, the video."""

from __future__ import annotations

import json
import re
import secrets
import shutil
from datetime import datetime
from pathlib import Path
from threading import Lock

from vision_hackathon.mocap.take import FORMAT, take_document

VIDEO_NAME = "video"
_ID = re.compile(r"^[0-9a-z-]{6,40}$")


def _meta(doc: dict, folder: Path) -> dict:
    video = next(folder.glob(f"{VIDEO_NAME}.*"), None)
    frames = doc["frames"]
    return {
        "id": doc["id"], "name": doc["name"], "created": doc["created"],
        "duration": doc.get("duration", 0), "frame_count": len(frames),
        "source": doc.get("source", {}),
        "coverage": {  # share of frames in which the body / each hand was seen
            "body": round(sum(1 for f in frames if f.get("pose")) / max(len(frames), 1), 3),
            "left": round(sum(1 for f in frames if (f.get("hands") or {}).get("left"))
                          / max(len(frames), 1), 3),
            "right": round(sum(1 for f in frames if (f.get("hands") or {}).get("right"))
                           / max(len(frames), 1), 3),
        },
        "video": video.suffix if video else None,
    }


def convert_legacy(doc: dict) -> list[dict]:
    """Frames from the hackathon's version-1 recordings ({version: 1, frames: [{t ms, poses,
    gestures}]}), which kept the first person and hands without sides."""
    from vision_hackathon.tracking import assign_hands
    frames = []
    for f in doc["frames"]:
        pose = f["poses"][0] if f.get("poses") else None
        if pose:
            pose = {"image": pose["image"], "world": pose["world"]}
        hands = [{"image": [p[:2] for p in h["landmarks"]], "world": h["world"], "label": ""}
                 for h in f.get("gestures", []) if h.get("world")]
        frames.append({"t": round(f["t"] / 1000, 4), "pose": pose,
                       "hands": assign_hands(pose, hands, 16 / 9) if pose else
                       {"left": None, "right": None}})
    return frames


class Library:
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)
        self.lock = Lock()
        self.version = 0  # bumped on every change, so clients know to refresh
        self.metas: dict[str, dict] = {}
        for folder in root.iterdir():
            try:
                doc = json.loads((folder / "take.json").read_text())
                self.metas[doc["id"]] = _meta(doc, folder)
            except Exception:  # noqa: BLE001 - skip anything that isn't a readable take
                continue

    def _folder(self, take_id: str) -> Path:
        if not _ID.match(take_id):
            raise KeyError(take_id)
        return self.root / take_id

    def list(self) -> list[dict]:
        return sorted(self.metas.values(), key=lambda m: m["created"], reverse=True)

    def meta(self, take_id: str) -> dict:
        return self.metas[take_id]

    def document(self, take_id: str) -> dict:
        if take_id not in self.metas:
            raise KeyError(take_id)
        return json.loads((self._folder(take_id) / "take.json").read_text())

    def video(self, take_id: str) -> Path | None:
        if take_id not in self.metas:
            raise KeyError(take_id)
        return next(self._folder(take_id).glob(f"{VIDEO_NAME}.*"), None)

    def next_name(self, prefix="Take") -> str:
        numbers = [int(m.group(1)) for meta in self.metas.values()
                   if (m := re.fullmatch(rf"{prefix} (\d+)", meta["name"]))]
        return f"{prefix} {max(numbers, default=0) + 1}"

    def add(self, frames: list[dict], source: dict, name: str | None = None,
            video: Path | None = None) -> dict:
        now = datetime.now()
        take_id = f"{now:%Y%m%d-%H%M%S}-{secrets.token_hex(2)}"
        with self.lock:
            name = (name or "").strip() or self.next_name()
            doc = take_document(take_id, name, now.isoformat(timespec="seconds"), source, frames)
            folder = self._folder(take_id)
            folder.mkdir(parents=True)
            (folder / "take.json").write_text(json.dumps(doc, separators=(",", ":")))
            if video is not None:
                shutil.move(str(video), folder / f"{VIDEO_NAME}{video.suffix.lower()}")
            self.metas[take_id] = _meta(doc, folder)
            self.version += 1
            return self.metas[take_id]

    def replace_motion(self, take_id: str, frames: list[dict], source: dict) -> dict:
        """Swap a take's tracked frames (and how they were tracked) for new ones, keeping its
        id, name, date and video."""
        with self.lock:
            folder = self._folder(take_id)
            old = json.loads((folder / "take.json").read_text())
            doc = take_document(take_id, old["name"], old["created"],
                                {**old.get("source", {}), **source}, frames)
            tmp = folder / "take.json.part"
            tmp.write_text(json.dumps(doc, separators=(",", ":")))
            tmp.replace(folder / "take.json")
            self.metas[take_id] = _meta(doc, folder)
            self.version += 1
            return self.metas[take_id]

    def add_document(self, doc: dict, name: str | None = None) -> dict:
        """A take file loaded by the user: this app's format, or the hackathon's version 1."""
        if doc.get("format") == FORMAT:
            frames, source = doc["frames"], doc.get("source", {})
            name = name or doc.get("name")
        elif doc.get("version") == 1 and isinstance(doc.get("frames"), list):
            frames, source = convert_legacy(doc), {"kind": "legacy", "width": 16, "height": 9}
        else:
            raise ValueError("not a take file")
        if not frames:
            raise ValueError("the take has no frames")
        return self.add(frames, source, name)

    def rename(self, take_id: str, name: str) -> dict:
        name = name.strip()
        if not name:
            raise ValueError("name can't be empty")
        with self.lock:
            path = self._folder(take_id) / "take.json"
            doc = json.loads(path.read_text())
            doc["name"] = name
            path.write_text(json.dumps(doc, separators=(",", ":")))
            self.metas[take_id]["name"] = name
            self.version += 1
            return self.metas[take_id]

    def delete(self, take_id: str):
        with self.lock:
            if take_id not in self.metas:
                raise KeyError(take_id)
            shutil.rmtree(self._folder(take_id))
            del self.metas[take_id]
            self.version += 1
