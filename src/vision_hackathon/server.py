"""Flask app serving an MJPEG live preview of the Pi camera with MediaPipe overlays."""

import argparse
import atexit
import json
import logging
from pathlib import Path

from flask import Flask, Response, jsonify, render_template, request

from vision_hackathon.camera import Camera, open_camera
from vision_hackathon.vision import Vision


def create_app(camera: Camera, vision: Vision) -> Flask:
    app = Flask(__name__)

    @app.route("/")
    def index():
        return render_template(
            "index.html", rotate=vision.rotate, width=camera.width, height=camera.height
        )

    @app.route("/stream.mjpg")
    def stream():
        def generate():
            for frame in camera.frames():
                yield (
                    b"--frame\r\nContent-Type: image/jpeg\r\n"
                    b"Content-Length: " + str(len(frame)).encode() + b"\r\n\r\n"
                    + frame + b"\r\n"
                )

        return Response(generate(), mimetype="multipart/x-mixed-replace; boundary=frame")

    @app.route("/snapshot.jpg")
    def snapshot():
        return Response(camera.buffer.wait_frame(), mimetype="image/jpeg")

    @app.route("/events")
    def events():
        def generate():
            while True:
                yield f"data: {json.dumps(vision.wait_results())}\n\n"

        return Response(generate(), mimetype="text/event-stream")

    @app.route("/api/modes", methods=["GET", "POST"])
    def modes():
        if request.method == "POST":
            for name, on in request.get_json().items():
                if name in vision.enabled:
                    vision.enabled[name] = bool(on)
        return jsonify(vision.enabled)

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--camera", default=None,
                        help="OpenCV camera index, video file or stream URL "
                             "(default: rpicam-vid on a Pi, else webcam 0)")
    parser.add_argument("--rotate", type=int, default=None, choices=[0, 90, 180, 270],
                        help="clockwise rotation to apply to the camera image "
                             "(default: 90 for the Pi camera, which is mounted sideways, else 0)")
    parser.add_argument("--models-dir", type=Path, default=Path("models"))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)

    camera = open_camera(args.camera, args.width, args.height, args.fps)
    if args.rotate is None:
        args.rotate = 90 if type(camera) is Camera else 0
    vision = Vision(camera, args.models_dir, args.rotate)
    camera.start()
    atexit.register(camera.stop)
    vision.start()

    app = create_app(camera, vision)
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
