#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
PORT="${AGY_GO_PORT:-17480}"
echo "Starting AGY Go Sync Hub on http://127.0.0.1:${PORT} ..."

if [ ! -f "bridge/dist/index.js" ]; then
  echo "Building workspaces first..."
  npm run build
fi

if command -v open >/dev/null 2>&1; then
  (sleep 1 && open "http://127.0.0.1:${PORT}") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1 && xdg-open "http://127.0.0.1:${PORT}") &
fi

exec node bridge/dist/index.js
