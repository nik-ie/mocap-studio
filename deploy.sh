#!/usr/bin/env bash
# Build the interface, push the current branch to the Pi, copy the build over and (re)start.
set -euo pipefail
PI=${PI:-twogirlsonepi@10.64.208.177}
DIR=${DIR:-vision_hackathon}

(cd frontend && npm run build)
git push pi HEAD:main
rsync -az --delete frontend/build/ "$PI:$DIR/frontend/build/"
ssh "$PI" "cd $DIR && \
  ~/.local/bin/uv sync && \
  sudo systemctl restart vision-hackathon 2>/dev/null || echo 'service not installed; run: uv run mocap-studio'"
