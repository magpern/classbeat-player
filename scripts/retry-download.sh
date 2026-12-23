#!/usr/bin/env bash
# Runs a command that only downloads, and tries it again after a short outage (#1182). The command may also unpack
# what it downloaded, if doing that again after half of it is safe (sdkmanager, pod install, Electron's install.js).
# Never wrap a test, a build, a system package install or a write to a service in it: scripts/test-retry-uses.mjs
# lists every use and fails on a new one.
# Usage: scripts/retry-download.sh [--data] <what: the host and the file or package> <command> [args...]
# Up to 5 attempts with a growing wait (15, 30, 45, 60 seconds). A checksum or integrity error is not
# an outage: it fails at once. An attempt that has not ended after 150 seconds is ended and counts as a failed
# one; all attempts together get 480 seconds, less than the shortest job's 10 minutes, so that this script and not
# the job's limit ends a download that hangs (#1194). A download that still fails names the host and the file, and
# the last address the command printed. The query string of every address is removed from what is printed, so a
# signed link never reaches the log.
# The command's output is shown on stderr while it runs. With --data its stdout is the file a caller reads: it is
# not shown, and only a successful attempt's is passed on, unchanged.
# DOWNLOAD_WAIT_UNIT, DOWNLOAD_LIMIT and DOWNLOAD_TOTAL (seconds; default 15, 150, 480) are for the test script.
set -uo pipefail
data=0
if [ "${1:-}" = --data ]; then data=1; shift; fi
what=${1:?usage: retry-download.sh [--data] <what> <command> [args...]}
shift
[ $# -gt 0 ] || { echo "retry-download: no command" >&2; exit 2; }
# shellcheck source=scripts/watched-run.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/watched-run.sh"
unit=${DOWNLOAD_WAIT_UNIT:-15}
limit=${DOWNLOAD_LIMIT:-150}
deadline=$((SECONDS + ${DOWNLOAD_TOTAL:-480}))
attempts=5
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
out="$tmp/log"
[ "$data" -eq 0 ] || out="$tmp/out"
why=""

for ((attempt = 1; attempt <= attempts; attempt++)); do
  left=$((deadline - SECONDS))
  [ "$left" -lt "$limit" ] || left=$limit
  echo "downloading: $what (attempt $attempt of $attempts, at most ${left}s)" >&2
  watched_run "$left" "$tmp/log" "$out" "$@"
  status=$?
  if [ "$status" -eq 0 ]; then
    [ "$data" -eq 0 ] || cat "$out"
    exit 0
  fi
  why=""
  [ "$status" -ne 124 ] || why=" (no end after ${left}s)"
  # A failed attempt's data is most likely an error answer: shown, so that the log says what came back.
  [ "$data" -eq 0 ] || redact <"$out" >&2
  if grep -Eqi 'did not match expected checksum|integrity checksum failed|EINTEGRITY' "$tmp/log" "$out"; then
    echo "::error::download refused: $what failed its checksum; not retried" >&2
    exit 1
  fi
  # No wait that would use up the time: at least one second is left for the next attempt.
  if [ "$attempt" -ge "$attempts" ] || [ $((deadline - SECONDS)) -le $((attempt * unit)) ]; then break; fi
  echo "download failed (attempt $attempt of $attempts): $what$why; waiting $((attempt * unit))s" >&2
  sleep $((attempt * unit))
done
url=$(cat "$out" "$tmp/log" | last_address)
echo "::error::download failed after $attempt attempts: $what$why${url:+ (last address: $url)}" >&2
exit 1
