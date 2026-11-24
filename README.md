# vision-hackathon

Live preview of the Raspberry Pi 4 camera in the browser (hardware MJPEG via picamera2 + Flask).

## Pi setup (once)

The Pi needs `python3-picamera2` from apt (preinstalled on Raspberry Pi OS). The venv uses the
system Python with system site-packages so it can import picamera2/libcamera:

```sh
uv venv --system-site-packages
uv sync
uv run camera-server        # http://<pi-ip>:8000
```

Options: `--port`, `--width`, `--height`, `--fps`.

## Deploying from your laptop

The Pi holds a git checkout that accepts pushes (`receive.denyCurrentBranch=updateInstead`):

```sh
git remote add pi twogirlsonepi@10.64.208.177:vision_hackathon
./deploy.sh
```

Optional: run on boot with systemd:

```sh
sudo cp vision-hackathon.service /etc/systemd/system/
sudo systemctl enable --now vision-hackathon
```

## Endpoints

- `/` – preview page
- `/stream.mjpg` – raw MJPEG stream
- `/snapshot.jpg` – latest frame
