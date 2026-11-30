#!/usr/bin/env bash
# Checks that each screenshot upload in the CI workflow names only PNG files in its own directory, so no env
# file, token or other output can be swept in: `app-screenshots` (#875) uploads player/mobile/screenshots/*.png,
# `ios-screenshots` (#941, #990) uploads ${{ runner.temp }}/ios-screenshots/*.png.
# Usage: check-screenshot-uploads.sh [workflow-file]   (default: .github/workflows/ci.yml)
set -euo pipefail
wf="${1:-.github/workflows/ci.yml}"
check() { # check <artifact name> <the one allowed path>
  # Print the `path:` value lines of the upload-artifact step whose `name:` is the artifact.
  local paths
  paths="$(awk -v want="$1" '
    /^      - / { if (name == want) exit; name = ""; inpath = 0 }
    /^          name: / { name = $2 }
    name == want && /^          path:/ { inpath = 1; sub(/^          path: *\|?/, ""); if ($0 != "") print; next }
    inpath && /^            / { sub(/^ +/, ""); print; next }
    inpath && /^          [a-z]/ { inpath = 0 }
  ' "$wf")"
  if [ -z "$paths" ]; then
    echo "check-screenshot-uploads: no $1 upload path found in $wf" >&2
    exit 1
  fi
  if [ "$paths" != "$2" ]; then
    echo "check-screenshot-uploads: $1 must upload exactly $2, got:" >&2
    printf '%s\n' "$paths" >&2
    exit 1
  fi
  echo "ok $1 uploads only $2"
}
check app-screenshots 'player/mobile/screenshots/*.png'
# shellcheck disable=SC2016 # the expression is the workflow's text, not ours to expand
check ios-screenshots '${{ runner.temp }}/ios-screenshots/*.png'
# The iOS upload must be preceded by the run-start marker and the freshness check (#1004).
# shellcheck disable=SC2016 # literal workflow text
for needle in 'touch "$RUNNER_TEMP/ios-run-start"' 'scripts/check-ios-shots-fresh.sh "$RUNNER_TEMP/ios-screenshots" "$RUNNER_TEMP/ios-run-start"'; do
  grep -qF -- "$needle" "$wf" || { echo "check-screenshot-uploads: $wf lacks: $needle" >&2; exit 1; }
done
line() { grep -nF -- "$1" "$wf" | head -n1 | cut -d: -f1; }
m="$(line '- name: Mark the start of the iOS test run')"
x="$(line 'xcodebuild test')"
c="$(line '- name: Check the iOS screenshots are all from this run')"
u="$(line '- name: Keep the iOS screenshots')"
if [ -z "$m" ] || [ -z "$x" ] || [ -z "$c" ] || [ -z "$u" ] || ! [ "$m" -lt "$x" ] || ! [ "$c" -lt "$u" ]; then
  echo "check-screenshot-uploads: the iOS marker must precede xcodebuild and the freshness check must precede the upload" >&2
  exit 1
fi
if ! sed -n "${c},${u}p" "$wf" | grep -qF 'id: ios_fresh'; then
  echo "check-screenshot-uploads: the iOS freshness check needs id: ios_fresh" >&2
  exit 1
fi
if ! sed -n "${u},\$p" "$wf" | sed -n '1,3p' | grep -qF "steps.ios_fresh.outcome != 'failure'"; then
  echo "check-screenshot-uploads: the iOS upload must be gated on the freshness check not failing" >&2
  exit 1
fi
echo "ok ios-screenshots is checked for stale shots before upload, and the upload is gated on it"
