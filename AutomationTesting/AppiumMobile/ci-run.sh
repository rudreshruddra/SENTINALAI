#!/usr/bin/env bash
set -euo pipefail

exec > >(tee /tmp/ci-run.log) 2>&1

on_err() {
  local tail_out
  tail_out="$( (tail -n 15 /tmp/ci-run.log; echo '---APPIUM---'; tail -n 15 /tmp/appium.log) 2>/dev/null | tr '\n' '|' | cut -c1-1800 || true )"
  echo "::error::Appium CI failed: ${tail_out}"
}
trap on_err ERR

export APPIUM_HOME="${PWD}/.appium-home"
mkdir -p "${APPIUM_HOME}" AutomationTesting/Test_Results/Android

npm --prefix AutomationTesting/AppiumMobile install --loglevel=error --no-audit --no-fund

APPIUM_BIN="./AutomationTesting/AppiumMobile/node_modules/.bin/appium"
"${APPIUM_BIN}" driver install uiautomator2@3

adb wait-for-device
adb shell input keyevent 82 || true
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk

"${APPIUM_BIN}" --address 127.0.0.1 --port 4723 --log-level warn > /tmp/appium.log 2>&1 &
APPIUM_PID=$!
trap 'cp /tmp/appium.log AutomationTesting/Test_Results/Android/appium.log 2>/dev/null || true; kill "${APPIUM_PID}" 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:4723/status >/dev/null; then
    break
  fi
  sleep 1
done

curl -sf http://127.0.0.1:4723/status >/dev/null

export APK_PATH="${PWD}/frontend/android/app/build/outputs/apk/debug/app-debug.apk"
npm --prefix AutomationTesting/AppiumMobile test
