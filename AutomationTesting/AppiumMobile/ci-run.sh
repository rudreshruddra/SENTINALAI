#!/usr/bin/env bash
set -euo pipefail

export APPIUM_HOME="${PWD}/.appium-home"
mkdir -p "${APPIUM_HOME}" AutomationTesting/Test_Results/Android

npm --prefix AutomationTesting/AppiumMobile install

APPIUM_BIN="./AutomationTesting/AppiumMobile/node_modules/.bin/appium"
if ! "${APPIUM_BIN}" driver list --installed --json | grep -q '"uiautomator2"'; then
  "${APPIUM_BIN}" driver install uiautomator2
fi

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
