#!/usr/bin/env bash
# Usage: scripts/gradle-resolve-deps.sh <gradle project dir>
# Downloads a Gradle project's dependencies before its tests (#1096). Maven Central answers HTTP 429
# under load and Gradle does not retry that, so this retries the download-only task with a growing wait.
# Only downloads are retried; no test runs here. After the last attempt it fails, with the Gradle output above it.
set -euo pipefail
dir=${1:?usage: gradle-resolve-deps.sh <gradle project dir>}
init="$(cd "$(dirname "$0")" && pwd)/ci-resolve-deps.init.gradle"
cd "$dir"
for attempt in 1 2 3 4 5; do
  if ./gradlew --no-daemon -q -I "$init" ciResolveDependencies; then
    echo "dependencies resolved (attempt $attempt)"
    exit 0
  fi
  [ "$attempt" -lt 5 ] || break
  wait=$((attempt * 30))
  echo "dependency download failed (attempt $attempt of 5); waiting ${wait}s" >&2
  sleep "$wait"
done
echo "dependencies could not be downloaded after 5 attempts (see the Gradle output above)" >&2
exit 1
