"""Mocap Studio server: live capture, video import, the take library and exports, over HTTP.

The user interface is a single-page app (frontend/, built into frontend/build) that talks to
the JSON API under /api, a server-sent event stream for live tracking and status, and an MJPEG
stream of the camera.
"""

from __future__ import annotations

import argparse
import atexit
import json
import logging
import re
import time
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_file, send_from_directory

from vision_hackathon import media, mocap
from vision_hackathon.camera import CameraManager
from vision_hackathon.importer import Importer
from vision_hackathon.library import Library
from vision_hackathon.live import LiveTracker
from vision_hackathon.mocap.landmarks import HAND_EDGES, POSE_EDGES
from vision_hackathon.mocap.take import arrays_from_document
from vision_hackathon.settings import Settings

log = logging.getLogger(__name__)
REPO = Path(__file__).resolve().parents[2]


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def create_app(cameras: CameraManager, settings: Settings, tracker: LiveTracker,
               library: Library, importer: Importer, web_dir: Path) -> Flask:
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 ** 3  # video uploads

    @app.errorhandler(ApiError)
    def api_error(err):
        return jsonify(error=str(err)), err.status

    @app.errorhandler(KeyError)
    def not_found(err):
        return jsonify(error=f"not found: {err}"), 404

    def status() -> dict:
        return {
            "settings": settings.snapshot(),
            "camera": cameras.info(),
            "tracker": {"status": tracker.status, "fps": round(tracker.fps, 1)},
            "recording": tracker.recording_state(),
            "jobs": importer.list(),
            "uploads": importer.list_uploads(),
            "takes_version": library.version,
        }

    # -- live ------------------------------------------------------------------------------

    @app.get("/api/status")
    def get_status():
        return jsonify(status() | {"edges": {"pose": POSE_EDGES, "hand": HAND_EDGES}})

    @app.get("/api/events")
    def events():
        """SSE: `frame` events with each tracked frame; `status` events when anything changes
        (and twice a second while recording, for the timer)."""
        def generate():
            seq, last_status, last_sent = 0, None, 0.0
            while True:
                seq, frame = tracker.wait(seq, timeout=0.5)
                yield f"event: frame\ndata: {json.dumps(frame, separators=(',', ':'))}\n\n"
                now = time.monotonic()
                st = status()
                key = json.dumps(st, sort_keys=True)
                if key != last_status and (now - last_sent > 0.25 or last_status is None
                                           or st["recording"] is None):
                    last_status, last_sent = key, now
                    yield f"event: status\ndata: {key}\n\n"

        return Response(generate(), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.get("/stream.mjpg")
    def stream():
        def generate():
            while True:
                frame = cameras.wait_frame()
                if frame is not None:
                    yield (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                           + str(len(frame)).encode() + b"\r\n\r\n" + frame + b"\r\n")

        return Response(generate(), mimetype="multipart/x-mixed-replace; boundary=frame")

    @app.get("/snapshot.jpg")
    def snapshot():
        frame = cameras.wait_frame()
        if frame is None:
            abort(404)
        return Response(frame, mimetype="image/jpeg")

    @app.route("/api/settings", methods=["GET", "PATCH"])
    def settings_route():
        if request.method == "PATCH":
            try:
                changed = settings.update(request.get_json(force=True) or {})
            except (KeyError, ValueError, TypeError) as exc:
                raise ApiError(f"invalid setting: {exc}")
            if "camera" in changed:
                cameras.open(changed["camera"])
        return jsonify(settings.snapshot())

    @app.post("/api/record/start")
    def record_start():
        if not tracker.start_recording():
            raise ApiError("already recording", 409)
        return jsonify(tracker.recording_state())

    @app.post("/api/record/stop")
    def record_stop():
        result = tracker.stop_recording()
        if result is None:
            raise ApiError("not recording", 409)
        frames, meta = result
        if request.args.get("discard") or not frames:
            return jsonify(take=None, discarded=True)
        return jsonify(take=library.add(frames, meta))

    # -- library ---------------------------------------------------------------------------

    @app.get("/api/takes")
    def takes():
        return jsonify(library.list())

    @app.post("/api/takes")
    def upload_take():
        file = request.files.get("file")
        if not file:
            raise ApiError("no file")
        try:
            doc = json.load(file.stream)
            return jsonify(library.add_document(doc)), 201
        except (ValueError, KeyError, TypeError) as exc:
            raise ApiError(f"Couldn't load {file.filename}: {exc}")

    @app.route("/api/takes/<take_id>", methods=["GET", "PATCH", "DELETE"])
    def take(take_id):
        if request.method == "PATCH":
            try:
                return jsonify(library.rename(take_id, (request.get_json() or {}).get("name", "")))
            except ValueError as exc:
                raise ApiError(str(exc))
        if request.method == "DELETE":
            library.delete(take_id)
            return "", 204
        return jsonify(library.meta(take_id))

    @app.get("/api/takes/<take_id>/raw")
    def take_raw(take_id):
        return jsonify(library.document(take_id))

    def export_options(take_id) -> tuple[dict, dict]:
        doc = library.document(take_id)
        opts = {k: request.args.get(k) for k in
                ("fps", "smoothing", "root_smoothing", "root_mode", "fov", "max_gap", "units")}
        # The camera's field of view is a property of the take unless overridden.
        if opts["fov"] is None:
            opts["fov"] = doc.get("source", {}).get("fov")
        return doc, {k: v for k, v in opts.items() if v is not None}

    @app.get("/api/takes/<take_id>/preview")
    def take_preview(take_id):
        doc, opts = export_options(take_id)
        try:
            return jsonify(mocap.preview(arrays_from_document(doc), opts))
        except ValueError as exc:
            raise ApiError(str(exc), 422)

    @app.get("/api/takes/<take_id>/export.<fmt>")
    def take_export(take_id, fmt):
        if fmt not in mocap.FORMATS:
            raise ApiError(f"unknown format {fmt}", 404)
        doc, opts = export_options(take_id)
        try:
            data = mocap.export(arrays_from_document(doc), doc, fmt, opts)
        except ValueError as exc:
            raise ApiError(str(exc), 422)
        mimetype, ext = mocap.FORMATS[fmt]
        name = re.sub(r"[^\w\- ]+", "", doc["name"]).strip().replace(" ", "_") or "take"
        return Response(data, mimetype=mimetype, headers={
            "Content-Disposition": f'attachment; filename="{name}.{ext}"'})

    @app.get("/api/takes/<take_id>/video")
    def take_video(take_id):
        path = library.video(take_id)
        if path is None:
            abort(404)
        return send_file(path, conditional=True)

    # -- looking at videos -----------------------------------------------------------------
    # The same three views of a staged upload and of an imported take's kept video: a still at
    # any time and rotation, the pose found in it, and a suggested rotation.

    def video_path(kind: str, item_id: str) -> tuple[Path, float]:
        if kind == "uploads":
            staged = importer.uploads[item_id]
            return Path(staged.path), staged.info["duration"]
        path = library.video(item_id)
        if path is None:
            raise ApiError("this take has no video", 404)
        return path, library.meta(item_id)["duration"]

    def still_args() -> tuple[float, int]:
        try:
            t, degrees = float(request.args.get("t", 0)), int(request.args.get("rotate", 0))
        except ValueError:
            raise ApiError("t and rotate must be numbers")
        if degrees not in media.ROTATIONS:
            raise ApiError("rotate must be 0, 90, 180 or 270")
        return t, degrees

    @app.get("/api/<any(uploads, takes):kind>/<item_id>/frame.jpg")
    def video_frame(kind, item_id):
        path, _ = video_path(kind, item_id)
        t, degrees = still_args()
        try:
            width = min(int(request.args.get("w", media.PREVIEW_WIDTH)), media.MAX_WIDTH)
        except ValueError:
            raise ApiError("w must be a number")
        try:
            rgb = media.rotate(media.read_frames(path, [t], max(width, 64))[0], degrees)
        except ValueError as exc:
            raise ApiError(str(exc), 422)
        return Response(media.jpeg(rgb), mimetype="image/jpeg",
                        headers={"Cache-Control": "max-age=3600"})

    @app.get("/api/<any(uploads, takes):kind>/<item_id>/look")
    def video_look(kind, item_id):
        path, _ = video_path(kind, item_id)
        t, degrees = still_args()
        try:
            rgb, pose = importer.inspector.look(path, t, degrees)
        except ValueError as exc:
            raise ApiError(str(exc), 422)
        upright = media.uprightness(pose, rgb.shape[1], rgb.shape[0]) if pose else None
        return jsonify(pose=pose and pose["image"], upright=upright,
                       width=rgb.shape[1], height=rgb.shape[0])

    @app.get("/api/<any(uploads, takes):kind>/<item_id>/orientation")
    def video_orientation(kind, item_id):
        if kind == "uploads":
            return jsonify(importer.suggest(item_id))
        path, duration = video_path(kind, item_id)
        return jsonify(importer.inspector.suggest_rotation(path, duration))

    # -- import ----------------------------------------------------------------------------

    @app.route("/api/uploads", methods=["GET", "POST"])
    def uploads():
        if request.method == "POST":
            file = request.files.get("file")
            if not file or not file.filename:
                raise ApiError("no video file")
            try:
                return jsonify(importer.stage(file, file.filename).public()), 201
            except ValueError as exc:
                raise ApiError(str(exc))
        return jsonify(importer.list_uploads())

    @app.delete("/api/uploads/<upload_id>")
    def discard_upload(upload_id):
        importer.discard(upload_id)
        return "", 204

    @app.route("/api/imports", methods=["GET", "POST"])
    def imports():
        if request.method == "POST":
            file = request.files.get("file")
            try:
                if file and file.filename:  # upload and import in one go (scripts, curl)
                    upload_id = importer.stage(file, file.filename).id
                    options = json.loads(request.form.get("options", "{}"))
                else:
                    body = request.get_json(force=True) or {}
                    upload_id, options = body.get("upload", ""), body.get("options", {})
                job = importer.submit(upload_id, options)
            except ValueError as exc:
                raise ApiError(str(exc))
            return jsonify(job.public()), 201
        return jsonify(importer.list())

    @app.delete("/api/imports/<job_id>")
    def cancel_import(job_id):
        job = importer.jobs[job_id]
        if job.state in ("queued", "running"):
            importer.cancel(job_id)
        else:
            importer.dismiss(job_id)
        return "", 204

    @app.post("/api/takes/<take_id>/retrack")
    def retrack(take_id):
        try:
            job = importer.retrack(take_id, request.get_json(force=True) or {})
        except ValueError as exc:
            raise ApiError(str(exc), 409)
        return jsonify(job.public()), 201

    # -- the app ---------------------------------------------------------------------------

    @app.get("/")
    @app.get("/<path:path>")
    def web(path="index.html"):
        if path.startswith("api/"):
            abort(404)
        if (web_dir / path).is_file():
            return send_from_directory(web_dir, path)
        if (web_dir / "index.html").is_file():
            return send_from_directory(web_dir, "index.html")  # client-side routes
        return Response("The interface isn't built yet: run `npm install && npm run build` in "
                        "frontend/, or `npm run dev` there for development.", 503,
                        mimetype="text/plain")

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--camera", default=None,
                        help="OpenCV camera index, video file or stream URL, or 'none' "
                             "(default: the saved setting; at first rpicam-vid on a Pi, else "
                             "webcam 0)")
    parser.add_argument("--rotate", type=int, default=None, choices=[0, 90, 180, 270],
                        help="clockwise rotation of the camera image (saved as a setting)")
    parser.add_argument("--data-dir", type=Path, default=REPO / "data",
                        help="where takes and settings are kept")
    parser.add_argument("--models-dir", type=Path, default=REPO / "models")
    parser.add_argument("--web-dir", type=Path, default=REPO / "frontend" / "build")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    settings = Settings(args.data_dir / "settings.json",
                        {"camera": args.camera, "rotate": args.rotate})
    cameras = CameraManager(args.width, args.height, args.fps)
    cameras.open(settings["camera"])
    atexit.register(cameras.stop)
    tracker = LiveTracker(cameras, settings, args.models_dir)
    tracker.start()
    library = Library(args.data_dir / "takes")
    importer = Importer(library, tracker, args.models_dir, args.data_dir / "uploads")

    app = create_app(cameras, settings, tracker, library, importer, args.web_dir)
    log.info("Mocap Studio on http://localhost:%d", args.port)
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
