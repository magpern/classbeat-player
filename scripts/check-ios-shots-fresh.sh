#!/usr/bin/env bash
# Fails when a PNG in the iOS screenshot dir is not newer than the run's start marker (#1004), i.e. it was not
# written by this run's export: a stale shot cannot reach the `ios-screenshots` artifact under a current name.
# Usage: check-ios-shots-fresh.sh <shots-dir> <marker-file>
# A missing dir or zero PNGs passes (the export is allowed to find nothing); a missing marker fails.
set -euo pipefail
dir="${1:?shots-dir}"
marker="${2:?marker-file}"
if [ ! -f "$marker" ]; then
  echo "check-ios-shots-fresh: no run-start marker at $marker" >&2
  exit 1
fi
if [ ! -d "$dir" ]; then
  echo "ok no iOS shots dir"
  exit 0
fi
stale="$(find "$dir" -maxdepth 1 -type f -name '*.png' ! -newer "$marker" || true)"
if [ -n "$stale" ]; then
  echo "check-ios-shots-fresh: shots not produced by this run (not newer than the marker):" >&2
  printf '%s\n' "$stale" >&2
  exit 1
fi
echo "ok every iOS shot is newer than the run start"
