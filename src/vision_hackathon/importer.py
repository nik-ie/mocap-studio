"""Video import: track every frame of an uploaded video offline and save the result as a take.

Unlike live capture, nothing has to keep up with real time, so imports default to the most
accurate (Heavy) pose model and track every frame at the video's own rate. Jobs run one at a
time, and live tracking pauses meanwhile so the import gets the CPU.
"""

from __future__ import annotations

import logging
import secrets
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from queue import Queue
from threading import Lock, Thread

import cv2

from vision_hackathon.library import Library
from vision_hackathon.live import LiveTracker, rotate
from vision_hackathon.mocap.take import frame_from_result
from vision_hackathon.tracking import Landmarkers

log = logging.getLogger(__name__)

MAX_WIDTH = 1280  # frames are scaled down to this before tracking; the models work at 256 px


@dataclass
class Job:
    id: str
    file: str              # original file name
    path: str
    options: dict
    state: str = "queued"  # queued / running / done / failed / cancelled
    progress: float = 0.0
    frames_done: int = 0
    frames_total: int = 0
    detected: int = 0      # frames in which a body was found
    fps: float = 0.0       # processing speed
    eta: float | None = None
    take_id: str | None = None
    error: str | None = None
    created: float = field(default_factory=time.time)

    def public(self) -> dict:
        d = asdict(self)
        del d["path"]
        return d


class Importer:
    def __init__(self, library: Library, tracker: LiveTracker, model_dir: Path, upload_dir: Path):
        self.library, self.tracker, self.model_dir = library, tracker, model_dir
        self.upload_dir = upload_dir
        upload_dir.mkdir(parents=True, exist_ok=True)
        self.jobs: dict[str, Job] = {}
        self.queue: Queue[Job] = Queue()
        self.lock = Lock()
        self.version = 0  # bumped on every change, so status pushes only go out when needed
        Thread(target=self._worker, daemon=True, name="importer").start()

    def submit(self, upload, filename: str, options: dict) -> Job:
        suffix = Path(filename).suffix.lower() or ".mp4"
        job_id = secrets.token_hex(4)
        path = self.upload_dir / f"{job_id}{suffix}"
        upload.save(path)
        cap = cv2.VideoCapture(str(path))
        ok = cap.isOpened() and cap.read()[0]
        cap.release()
        if not ok:
            path.unlink(missing_ok=True)
            raise ValueError(f"Couldn't read {filename} as a video")
        job = Job(job_id, filename, str(path), options)
        with self.lock:
            self.jobs[job_id] = job
            self.version += 1
        self.queue.put(job)
        return job

    def cancel(self, job_id: str):
        job = self.jobs[job_id]
        if job.state in ("queued", "running"):
            job.state = "cancelled"
            self.version += 1

    def dismiss(self, job_id: str):
        with self.lock:
            job = self.jobs[job_id]
            if job.state in ("queued", "running"):
                raise ValueError("cancel the import first")
            del self.jobs[job_id]
            self.version += 1

    def list(self) -> list[dict]:
        return [j.public() for j in sorted(self.jobs.values(), key=lambda j: j.created)]

    def _worker(self):
        while True:
            job = self.queue.get()
            if job.state == "cancelled":
                Path(job.path).unlink(missing_ok=True)
                continue
            self.tracker.paused += 1
            try:
                self._run(job)
            except Exception as exc:  # noqa: BLE001 - reported to the user
                log.exception("Import of %s failed", job.file)
                job.state, job.error = "failed", str(exc)
            finally:
                self.tracker.paused -= 1
                self.version += 1
                Path(job.path).unlink(missing_ok=True)

    def _run(self, job: Job):
        opts = job.options
        job.state = "running"
        self.version += 1
        cap = cv2.VideoCapture(job.path)
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        if not 1 <= fps <= 1000:
            fps = 30.0
        job.frames_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
        stride = max(1, int(opts.get("stride", 1)))
        landmarkers = Landmarkers(self.model_dir, opts.get("quality", "heavy"),
                                  opts.get("hands", True), opts.get("min_confidence", 0.5))
        frames, size = [], None
        started = last_push = time.monotonic()
        index = 0
        try:
            while job.state == "running":
                ok, bgr = cap.read()
                if not ok:
                    break
                if index % stride == 0:
                    h, w = bgr.shape[:2]
                    if w > MAX_WIDTH:
                        bgr = cv2.resize(bgr, (MAX_WIDTH, round(h * MAX_WIDTH / w)),
                                         interpolation=cv2.INTER_AREA)
                    rgb = rotate(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB), opts.get("rotate", 0))
                    size = rgb.shape[1], rgb.shape[0]
                    t = index / fps
                    pose, hands = landmarkers.detect(rgb, int(t * 1000))
                    frames.append(frame_from_result(t, pose, hands))
                    job.detected += pose is not None
                index += 1
                job.frames_done = index
                now = time.monotonic()
                if now - last_push > 0.25:
                    job.fps = round(index / (now - started), 1)
                    if job.frames_total:
                        job.progress = min(index / job.frames_total, 0.999)
                        job.eta = round((job.frames_total - index) / max(job.fps, 1e-3), 1)
                    self.version += 1
                    last_push = now
        finally:
            cap.release()
            landmarkers.close()
        if job.state == "cancelled":
            return
        if not frames or job.detected == 0:
            raise ValueError("No one was found in this video")
        source = {"kind": "video", "file": job.file, "width": size[0], "height": size[1],
                  "fps": round(fps / stride, 3), "fov": float(opts.get("fov", 65.0)),
                  "rotate": opts.get("rotate", 0), "quality": opts.get("quality", "heavy"),
                  "hands": opts.get("hands", True)}
        # Keep the video next to the take for side-by-side review (a copy: the upload is
        # deleted when the job ends).
        video = Path(job.path)
        keep = video.with_name(video.stem + "-keep" + video.suffix)
        video.replace(keep)
        name = opts.get("name") or Path(job.file).stem
        meta = self.library.add(frames, source, name, keep)
        job.take_id, job.state, job.progress, job.eta = meta["id"], "done", 1.0, 0
