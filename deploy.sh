#!/usr/bin/env bash
# Push the current branch to the Pi and (re)start the server there.
set -euo pipefail
PI=${PI:-twogirlsonepi@10.64.208.177}
DIR=${DIR:-vision_hackathon}

git push pi HEAD:main
ssh "$PI" "cd $DIR && \
  ([ -d .venv ] || ~/.local/bin/uv venv --system-site-packages) && \
  ~/.local/bin/uv sync && \
  sudo systemctl restart vision-hackathon 2>/dev/null || echo 'service not installed; run: uv run camera-server'"
