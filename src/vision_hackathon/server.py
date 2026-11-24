"""Flask app serving an MJPEG live preview of the Pi camera."""

import argparse
import atexit

from flask import Flask, Response, render_template

from vision_hackathon.camera import Camera


def create_app(camera: Camera) -> Flask:
    app = Flask(__name__)

    @app.route("/")
    def index():
        return render_template("index.html")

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

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--fps", type=int, default=30)
    args = parser.parse_args()

    camera = Camera(args.width, args.height, args.fps)
    camera.start()
    atexit.register(camera.stop)

    app = create_app(camera)
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
