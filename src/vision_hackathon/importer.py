"""Video import: track every frame of a video offline and save the result as a take.

A video is uploaded first and held as a staged upload, so it can be previewed (and its
rotation checked) before any tracking; importing it then queues a job. An imported take keeps
its video, so it can be re-tracked later with different settings (say, a rotation that was
wrong the first time) — that's a job too, which replaces the take's motion in place.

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

from vision_hackathon import media
from vision_hackathon.library import Library
from vision_hackathon.live import LiveTracker, rotate
from vision_hackathon.mocap.take import frame_from_result
from vision_hackathon.tracking import Landmarkers

log = logging.getLogger(__name__)

# Options a job understands, and what a re-track inherits from the take unless told otherwise.
TRACKING_OPTIONS = ("quality", "hands", "min_confidence", "rotate", "stride", "fov")


@dataclass
class Upload:
    """A video uploaded for import but not imported yet."""
    id: str
    file: str
    path: str
    size: int
    info: dict
    suggestion: dict | None = None  # suggested rotation, once worked out
    created: float = field(default_factory=time.time)

    def public(self) -> dict:
        d = asdict(self)
        del d["path"]
        return d


@dataclass
class Job:
    id: str
    file: str              # original file name
    path: str
    options: dict
    kind: str = "import"   # import: makes a new take; retrack: replaces take_id's motion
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
        for stale in upload_dir.iterdir():  # staged uploads don't outlive the server
            stale.unlink(missing_ok=True)
        self.uploads: dict[str, Upload] = {}
        self.jobs: dict[str, Job] = {}
        self.queue: Queue[Job] = Queue()
        self.lock = Lock()
        self.version = 0  # bumped on every change, so status pushes only go out when needed
        self.inspector = media.Inspector(model_dir)
        Thread(target=self._worker, daemon=True, name="importer").start()

    # -- staged uploads ------------------------------------------------------------------------

    def stage(self, upload, filename: str) -> Upload:
        suffix = Path(filename).suffix.lower() or ".mp4"
        upload_id = secrets.token_hex(4)
        path = self.upload_dir / f"{upload_id}{suffix}"
        upload.save(path)
        try:
            info = media.info(path)
        except ValueError:
            path.unlink(missing_ok=True)
            raise ValueError(f"Couldn't read {filename} as a video")
        staged = Upload(upload_id, filename, str(path), path.stat().st_size, info)
        with self.lock:
            self.uploads[upload_id] = staged
            self.version += 1
        return staged

    def list_uploads(self) -> list[dict]:
        return [u.public() for u in sorted(self.uploads.values(), key=lambda u: u.created)]

    def discard(self, upload_id: str):
        with self.lock:
            staged = self.uploads.pop(upload_id)
            self.version += 1
        Path(staged.path).unlink(missing_ok=True)

    def suggest(self, upload_id: str) -> dict:
        staged = self.uploads[upload_id]
        if staged.suggestion is None:
            staged.suggestion = self.inspector.suggest_rotation(Path(staged.path),
                                                                staged.info["duration"])
        return staged.suggestion

    # -- jobs ----------------------------------------------------------------------------------

    def submit(self, upload_id: str, options: dict) -> Job:
        with self.lock:
            staged = self.uploads.pop(upload_id)
            job = Job(secrets.token_hex(4), staged.file, staged.path, options)
            job.frames_total = staged.info["frames"]
            self.jobs[job.id] = job
            self.version += 1
        self.queue.put(job)
        return job

    def retrack(self, take_id: str, options: dict) -> Job:
        """Track a take's kept video again and replace its motion with the result."""
        video = self.library.video(take_id)
        if video is None:
            raise ValueError("this take has no video to track again")
        meta = self.library.meta(take_id)
        if any(j.take_id == take_id and j.state in ("queued", "running")
               for j in self.jobs.values()):
            raise ValueError("this take is already being tracked again")
        source = meta["source"]
        merged = {k: source[k] for k in TRACKING_OPTIONS if k in source}
        merged.update({k: v for k, v in options.items() if k in TRACKING_OPTIONS})
        job = Job(secrets.token_hex(4), source.get("file") or meta["name"], str(video), merged,
                  kind="retrack", take_id=take_id)
        with self.lock:
            self.jobs[job.id] = job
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
            if job.state != "cancelled":
                self.tracker.paused += 1
                try:
                    self._run(job)
                except Exception as exc:  # noqa: BLE001 - reported to the user
                    log.exception("Import of %s failed", job.file)
                    job.state, job.error = "failed", str(exc)
                finally:
                    self.tracker.paused -= 1
            self.version += 1
            if job.kind == "import":  # the upload; a re-tracked take's video stays put
                Path(job.path).unlink(missing_ok=True)

    def _run(self, job: Job):
        opts = job.options
        job.state = "running"
        self.version += 1
        if not Path(job.path).exists():
            raise ValueError("the video is gone (was the take deleted?)")
        cap = cv2.VideoCapture(job.path)
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        if not 1 <= fps <= 1000:
            fps = 30.0
        job.frames_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
        stride = max(1, int(opts.get("stride", 1)))
        degrees = int(opts.get("rotate", 0))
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
                    rgb = rotate(cv2.cvtColor(media.scale_down(bgr), cv2.COLOR_BGR2RGB), degrees)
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
        job.frames_total = index
        if not frames or job.detected == 0:
            raise ValueError("No one was found in this video"
                             + (" — is the rotation right?" if job.kind == "retrack" or degrees
                                else ""))
        source = {"kind": "video", "file": job.file, "width": size[0], "height": size[1],
                  "fps": round(fps / stride, 3), "fov": float(opts.get("fov", 65.0)),
                  "rotate": degrees, "quality": opts.get("quality", "heavy"),
                  "hands": opts.get("hands", True), "stride": stride}
        if job.kind == "retrack":
            self.library.replace_motion(job.take_id, frames, source)
        else:
            name = opts.get("name") or Path(job.file).stem
            # The take keeps the video (moved, so the upload is gone when the job ends).
            video = Path(job.path)
            keep = video.with_name(video.stem + "-keep" + video.suffix)
            video.replace(keep)
            job.take_id = self.library.add(frames, source, name, keep)["id"]
        job.state, job.progress, job.eta = "done", 1.0, 0
