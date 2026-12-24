#!/usr/bin/env bash
# Checks the version inside a BUILT APK (issue #1309): the name in PLAYER_VERSION and the code in
# PLAYER_VERSION_CODE, or those of a development build when neither is set (player/mobile/android/app/build.gradle.kts).
# Read from the APK with aapt2 ($AAPT2, or aapt2 on the PATH). Without <apk> the `aapt2 dump badging` text
# is read from stdin, which is how scripts/test-check-apk-version.sh tests it.
# Usage: check-apk-version.sh [apk]
set -euo pipefail

name="${PLAYER_VERSION-development}"
code="${PLAYER_VERSION_CODE-1}"
[ -n "$name" ] && [ -n "$code" ] || { echo "PLAYER_VERSION or PLAYER_VERSION_CODE is empty" >&2; exit 1; }

if [ -n "${1-}" ]; then dump="$("${AAPT2:-aapt2}" dump badging "$1")"; else dump="$(cat)"; fi
line="$(grep '^package: ' <<<"$dump" || true)"
case "$line " in
  "package: name='org.classbeat.player' versionCode='$code' versionName='$name' "*) ;;
  *)
    echo "the APK is not version $name (code $code): ${line:-no package line}" >&2
    exit 1
    ;;
esac
echo "ok: the APK is version $name (code $code)"
