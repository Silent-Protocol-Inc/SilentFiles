#!/usr/bin/env bash
# The program that was just installed serves its page and lets the owner in. Used by release.yml on every system.
set -euo pipefail
mkdir -p files
"$SILENTFILES_BIN/silentfiles" files &
program=$!
trap 'kill "$program"' EXIT
for _ in $(seq 50); do curl -fsS http://127.0.0.1:8097/health && break; sleep 0.2; done
curl -fsS http://127.0.0.1:8097/ | grep -q '<title>'
curl -fsS -o /dev/null -w '%{http_code}\n' -H 'X-SilentFiles: 1' -H 'Content-Type: application/json' \
  -d "{\"password\":\"$SILENTFILES_PASSWORD\"}" http://127.0.0.1:8097/api/login | grep -qx 204
