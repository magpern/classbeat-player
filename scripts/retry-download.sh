#!/usr/bin/env bash
# Runs a command that only downloads, and tries it again after a short outage (#1182). Never wrap a
# test or a build in it.
# Usage: scripts/retry-download.sh <what: the host and the file or package> <command> [args...]
# Up to 5 attempts with a growing wait (15, 30, 45, 60 seconds). A checksum or integrity error is not
# an outage: it fails at once. A download that still fails names the host and the file, and the last
# address the command printed. The query string of every address is removed from what is printed about
# a failure and from stderr, so a signed link in an error never reaches the log.
# stdout carries only the successful attempt's stdout; a failed attempt's goes to stderr.
# DOWNLOAD_WAIT_UNIT (seconds, default 15) scales the wait; the test script sets it to 0.
set -uo pipefail
what=${1:?usage: retry-download.sh <what> <command> [args...]}
shift
[ $# -gt 0 ] || { echo "retry-download: no command" >&2; exit 2; }
unit=${DOWNLOAD_WAIT_UNIT:-15}
attempts=5
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
redact() { sed -E 's#(https?://[^ ?"'\'']+)\?[^ "'\'']*#\1?<redacted>#g' "$1"; }

for ((attempt = 1; attempt <= attempts; attempt++)); do
  "$@" >"$tmp/out" 2>"$tmp/err"
  status=$?
  redact "$tmp/err" >&2
  if [ "$status" -eq 0 ]; then
    cat "$tmp/out" # data (a caller reads it): passed through unchanged
    exit 0
  fi
  redact "$tmp/out" >&2
  if grep -Eqi 'did not match expected checksum|integrity checksum failed|EINTEGRITY' "$tmp/out" "$tmp/err"; then
    echo "::error::download refused: $what failed its checksum; not retried" >&2
    exit 1
  fi
  [ "$attempt" -lt "$attempts" ] || break
  echo "download failed (attempt $attempt of $attempts): $what; waiting $((attempt * unit))s" >&2
  sleep $((attempt * unit))
done
url=$(cat "$tmp/err" "$tmp/out" | grep -Eo 'https?://[^ "'\''<>)]+' | tail -n 1 | sed 's/?.*//')
echo "::error::download failed after $attempts attempts: $what${url:+ (last address: $url)}" >&2
exit 1
