#!/usr/bin/env bash
# Shows that a Gradle project refuses a library that was changed after it was downloaded (#1194): changes one byte of a
# library in Gradle's cache, runs a task that uses it, offline, and expects Gradle to refuse that file by its checksum
# in gradle/verification-metadata.xml. The library is put back whatever happens. Run it after the project was built.
# Usage: scripts/check-gradle-checksums.sh <gradle project dir> <group> <module> <task that uses it>
set -euo pipefail
[ $# -eq 4 ] || { echo "usage: check-gradle-checksums.sh <gradle project dir> <group> <module> <task>" >&2; exit 2; }
cache="${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/$2/$3"
library=""
if [ -d "$cache" ]; then
  library="$(find "$cache" -type f \( -name '*.jar' -o -name '*.aar' \) | LC_ALL=C sort | sed -n 1p)"
fi
[ -n "$library" ] || { echo "check-gradle-checksums: no library of $2:$3 in $cache: build the project first" >&2; exit 1; }
name="$(basename "$library")"
tmp="$(mktemp -d)"
cp -p "$library" "$tmp/library"
trap 'cp -p "$tmp/library" "$library"; rm -rf "$tmp"' EXIT
chmod u+w "$library"
printf 'x' >>"$library"
status=0
(cd "$1" && ./gradlew --no-daemon --offline "$4") >"$tmp/log" 2>&1 || status=$?
if [ "$status" -eq 0 ]; then
  echo "check-gradle-checksums: the build accepted a changed $name" >&2
  exit 1
fi
if ! grep -q 'Dependency verification failed' "$tmp/log" || ! grep -Fq "$name" "$tmp/log"; then
  echo "check-gradle-checksums: the build failed, but not for the checksum of $name:" >&2
  cat "$tmp/log" >&2
  exit 1
fi
echo "ok: a changed $name is refused"
