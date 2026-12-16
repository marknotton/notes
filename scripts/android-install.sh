#!/usr/bin/env bash
# Builds the Android app on this Mac and installs it on a connected phone or emulator.
# Usage: yarn android:install        (needs `adb` and a device with USB debugging on)
#
# It has to be signed with the same key as the releases, or Android refuses to
# install it over the release app (and the in-app update would fail the other way).
# Put the key's details in src-tauri/gen/android/keystore.properties (ignored by git):
#   storeFile=/full/path/to/notes-android.jks
#   storePassword=…
#   keyAlias=…
#   keyPassword=…
set -euo pipefail
cd "$(dirname "$0")/.."
props=src-tauri/gen/android/keystore.properties
[ -f "$props" ] || { echo "Missing $props. See the comment at the top of scripts/android-install.sh"; exit 1; }
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export NDK_HOME="${NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1)}"
yarn tauri android build --apk
apk=$(find src-tauri/gen/android/app/build/outputs/apk -name "*-release.apk" | head -1)
[ -n "$apk" ] || { echo "No signed APK was built"; exit 1; }
echo "Built $apk"
if adb devices | grep -qw device; then
  adb install -r "$apk" && echo "Installed. Open Notes on the device."
else
  echo "No device connected. Copy that file to the phone, or plug it in and run again."
fi
