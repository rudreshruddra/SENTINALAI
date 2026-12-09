#!/usr/bin/env bash
set -euo pipefail

if [ -n "${GITHUB_PATH:-}" ] && [ -f "${GITHUB_PATH}" ]; then
  while IFS= read -r line; do
    [ -n "$line" ] && export PATH="$line:$PATH"
  done < "${GITHUB_PATH}"
fi

adb install -r "${APK_PATH}"
appium --log-level warn > /tmp/appium.log 2>&1 &
for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:4723/status >/dev/null; then break; fi
  sleep 1
done

node node_modules/@wdio/cli/bin/wdio.js run wdio.conf.js
