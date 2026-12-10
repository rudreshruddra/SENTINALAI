#!/usr/bin/env bash
set -euo pipefail

export APPIUM_HOME="${PWD}/.appium-home"

npm install --prefix AutomationTesting/AppiumMobile
./AutomationTesting/AppiumMobile/node_modules/.bin/appium driver install uiautomator2 || true

adb wait-for-device
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk

./AutomationTesting/AppiumMobile/node_modules/.bin/appium --log-level warn > /tmp/appium.log 2>&1 &
APPIUM_PID=$!
trap 'kill "${APPIUM_PID}" 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:4723/status >/dev/null; then
    break
  fi
  sleep 1
done

if ! curl -sf http://127.0.0.1:4723/status >/dev/null; then
  echo "Appium failed to start. Log:"
  cat /tmp/appium.log || true
  exit 1
fi

export APK_PATH="${PWD}/frontend/android/app/build/outputs/apk/debug/app-debug.apk"
if ! npm --prefix AutomationTesting/AppiumMobile test; then
  echo "Appium tests failed. Appium log:"
  cat /tmp/appium.log || true
  exit 1
fi
