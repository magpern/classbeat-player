#!/usr/bin/env bash
# Checks the server's address inside a BUILT APK (issue #1339): the one in PLAYER_BACKEND_ORIGIN, or none when
# that is not set. Set but empty is an address that was lost on the way, and fails. The address is the constant
# BACKEND_ORIGIN that Gradle writes (player/mobile/android/app/build.gradle.kts), read from the APK with dexdump
# ($DEXDUMP, or dexdump on the PATH). Without <apk> the text of dexdump is read from stdin, which is how
# scripts/test-check-apk-address.sh tests it.
# Usage: check-apk-address.sh [apk]
set -euo pipefail

want="${PLAYER_BACKEND_ORIGIN-}"
[ -n "$want" ] || [ -z "${PLAYER_BACKEND_ORIGIN+set}" ] || { echo "PLAYER_BACKEND_ORIGIN is empty" >&2; exit 1; }

if [ -n "${1-}" ]; then dump="$("${DEXDUMP:-dexdump}" "$1")"; else dump="$(cat)"; fi
# The value of that field in that class, in its quotes. Every one is printed, so a second one is no match either.
found="$(awk '
  /^  Class descriptor  : / { own = ($0 == "  Class descriptor  : \047Lorg/classbeat/player/BuildConfig;\047"); field = 0 }
  own && /^      name          : / { field = ($0 == "      name          : \047BACKEND_ORIGIN\047") }
  own && field && sub(/^      value         : /, "") { print }
' <<<"$dump")"
if [ "$found" != "\"$want\"" ]; then
  echo "the APK's address is ${found:-not found}, not \"$want\"" >&2
  exit 1
fi
echo "ok: the APK carries ${want:-no address}"
