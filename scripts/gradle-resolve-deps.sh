#!/usr/bin/env bash
# Usage: scripts/gradle-resolve-deps.sh <gradle project dir>
# Downloads a Gradle project's dependencies before its tests (#1096). Gradle retries a request that gets an HTTP
# 429 or 5xx by itself, with the settings in GRADLE_OPTS of the workflows (6 attempts over about a minute, #1182).
# An outage of Maven Central that lasts longer (429, 5xx, timeout, reset) is retried here with a growing wait, up
# to 5 attempts. The Gradle distribution the wrapper downloads is covered too. Any other failure (a build or
# resolution error) fails at once, with Gradle's output above it. No test runs here.
# Every download is shown while Gradle runs (it holds its lines back for up to a minute). An attempt that has not ended after 8 minutes is ended and counts as a
# failed download; all attempts together get 18 minutes, less than the jobs' limits, and the message names the
# last address (#1194).
# A library that does not match the project's gradle/verification-metadata.xml fails at once (#1194). The step output
# "refused" then keeps the workflow from saving the cache with that file in it.
# GRADLE_RESOLVE_WAIT_UNIT, GRADLE_RESOLVE_LIMIT and GRADLE_RESOLVE_TOTAL (seconds; default 30, 480, 1080) are for
# the test script.
set -uo pipefail
dir=${1:?usage: gradle-resolve-deps.sh <gradle project dir>}
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/watched-run.sh
. "$here/watched-run.sh"
init="$here/ci-resolve-deps.init.gradle"
unit=${GRADLE_RESOLVE_WAIT_UNIT:-30}
limit=${GRADLE_RESOLVE_LIMIT:-480}
deadline=$((SECONDS + ${GRADLE_RESOLVE_TOTAL:-1080}))
transient='status code (429|5[0-9][0-9])|HTTP response code: (429|5[0-9][0-9])|timed out|Connection reset|Premature end of|Remote host terminated|Connection refused|UnknownHost'
log=$(mktemp)
trap 'rm -f "$log"' EXIT
# --info is what makes Gradle name each download; its lines about caching and artifact transforms are left out.
watched_show() { redact | grep -Ev '^ *$|^ *(Build cache is|Caching |Not caching|Not worth caching|Found locally available|Resource missing)' || true; }
cd "$dir" || exit 1
for attempt in 1 2 3 4 5; do
  left=$((deadline - SECONDS))
  [ "$left" -lt "$limit" ] || left=$limit
  watched_run "$left" "$log" "$log" ./gradlew --no-daemon --info -I "$init" ciResolveDependencies
  status=$?
  if [ "$status" -eq 0 ]; then
    echo "dependencies resolved (attempt $attempt)"
    exit 0
  fi
  if grep -q 'Dependency verification failed' "$log"; then
    [ -z "${GITHUB_OUTPUT:-}" ] || echo "refused=true" >>"$GITHUB_OUTPUT"
    echo "::error::a library does not match gradle/verification-metadata.xml; see the Gradle output above" >&2
    exit 1
  fi
  why=""
  if [ "$status" -eq 124 ]; then
    why=" (no end after ${left}s)"
  elif ! grep -Eq "$transient" "$log"; then
    echo "dependency resolution failed with an error that is not a download error; not retrying" >&2
    exit 1
  fi
  wait=$((attempt * unit))
  if [ "$attempt" -ge 5 ] || [ $((deadline - SECONDS)) -le "$wait" ]; then break; fi
  echo "dependency download failed (attempt $attempt of 5)$why; waiting ${wait}s" >&2
  sleep "$wait"
done
# Gradle's own help pages are not a download.
url=$(grep -Ev 'https://(docs|help)\.gradle\.org' "$log" | last_address)
echo "::error::dependencies could not be downloaded after $attempt attempts$why${url:+ (last address: $url)}; see the Gradle output above" >&2
exit 1
