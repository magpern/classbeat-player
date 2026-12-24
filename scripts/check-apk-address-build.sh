#!/usr/bin/env bash
# Builds the release APK once more with a server's address, as a release does (issue #1339), checks that the APK
# carries it, and removes the APK. Then an address that is empty or not valid must stop the build.
# For CI, after the app is built and its libraries are there. $DEXDUMP as for check-apk-address.sh.
# Usage: check-apk-address-build.sh <gradle project dir>
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${1:?usage: check-apk-address-build.sh <gradle project dir>}"
apk=app/build/outputs/apk/release/app-release-unsigned.apk
log="$(mktemp)"
trap 'rm -f "$log" "$apk"' EXIT

export PLAYER_BACKEND_ORIGIN=https://player.example.com:8443
rm -f "$apk"
./gradlew --no-daemon --offline assembleRelease
bash "$here/check-apk-address.sh" "$apk"

refuses() { # refuses <address> <what Gradle says>
  if PLAYER_BACKEND_ORIGIN="$1" ./gradlew --no-daemon --offline :app:tasks >"$log" 2>&1; then
    echo "the build took the address '$1'" >&2
    exit 1
  fi
  grep -Fq "$2" "$log" || { cat "$log" >&2; echo "the build failed on '$1' for another reason" >&2; exit 1; }
  echo "ok: the build refuses the address '$1'"
}
refuses "" "PLAYER_BACKEND_ORIGIN is empty"
refuses "https://*.example.com" "the backend's address must be an https origin"
