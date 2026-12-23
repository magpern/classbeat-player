#!/usr/bin/env bash
# Usage: scripts/gradle-resolve-deps.sh <gradle project dir>
# Downloads a Gradle project's dependencies before its tests (#1096). Maven Central answers HTTP 429
# under load and Gradle does not retry that, so a download error (429, 5xx, timeout, reset) is retried
# with a growing wait, up to 5 attempts. The Gradle distribution the wrapper downloads is covered too. Any other failure (a build or resolution error) fails at once,
# with Gradle's output above it. No test runs here.
# GRADLE_RESOLVE_WAIT_UNIT (seconds, default 30) scales the wait; the test script sets it to 0.
set -uo pipefail
dir=${1:?usage: gradle-resolve-deps.sh <gradle project dir>}
init="$(cd "$(dirname "$0")" && pwd)/ci-resolve-deps.init.gradle"
unit=${GRADLE_RESOLVE_WAIT_UNIT:-30}
transient='status code (429|5[0-9][0-9])|HTTP response code: (429|5[0-9][0-9])|timed out|Connection reset|Premature end of|Remote host terminated|Connection refused|UnknownHost'
log=$(mktemp)
trap 'rm -f "$log"' EXIT
cd "$dir" || exit 1
for attempt in 1 2 3 4 5; do
  ./gradlew --no-daemon -q -I "$init" ciResolveDependencies >"$log" 2>&1
  status=$?
  cat "$log"
  if [ "$status" -eq 0 ]; then
    echo "dependencies resolved (attempt $attempt)"
    exit 0
  fi
  if ! grep -Eq "$transient" "$log"; then
    echo "dependency resolution failed with an error that is not a download error; not retrying" >&2
    exit 1
  fi
  [ "$attempt" -lt 5 ] || break
  wait=$((attempt * unit))
  echo "dependency download failed (attempt $attempt of 5); waiting ${wait}s" >&2
  sleep "$wait"
done
url=$(grep -Eo "https?://[^ '\"<>)]+" "$log" | tail -n 1 | sed 's/?.*//')
echo "::error::dependencies could not be downloaded after 5 attempts${url:+ (last address: $url)}; see the Gradle output above" >&2
exit 1
