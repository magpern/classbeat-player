#!/usr/bin/env bash
# Tests check-screenshot-uploads.sh on the real workflow and on mutated copies (#875).
# shellcheck disable=SC2016 # the sed expressions carry the workflow's ${{ }} text literally
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
wf="$here/../.github/workflows/ci.yml"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
expect() { # expect <ok|fail> <name> <file>
  local rc=0
  bash "$here/check-screenshot-uploads.sh" "$3" >/dev/null 2>&1 || rc=$?
  if { [ "$1" = ok ] && [ "$rc" -eq 0 ]; } || { [ "$1" = fail ] && [ "$rc" -eq 1 ]; }; then
    echo "ok   $2"
  else
    echo "FAIL $2 (exit $rc)" >&2
    fail=1
  fi
}
mutate() { # mutate <out> <sed expression>: edits only inside the app-screenshots step
  sed "/name: app-screenshots/,/retention-days/ $2" "$wf" >"$1"
  if cmp -s "$wf" "$1"; then echo "FAIL mutation changed nothing" >&2; fail=1; fi
}
expect ok "the workflow uploads only the PNG files" "$wf"
mutate "$tmp/dir" 's#path: player/mobile/screenshots/\*\.png#path: player/mobile/screenshots/#'
expect fail "mutation: the whole directory" "$tmp/dir"
mutate "$tmp/glob" 's#path: player/mobile/screenshots/\*\.png#path: player/mobile/*#'
expect fail "mutation: a wider glob" "$tmp/glob"
mutate "$tmp/multi" 's#path: player/mobile/screenshots/\*\.png#path: |\n            player/mobile/screenshots/*.png\n            player/mobile/.env#'
expect fail "mutation: an extra file named" "$tmp/multi"
grep -v 'name: app-screenshots' "$wf" >"$tmp/gone"
expect fail "mutation: the upload is missing" "$tmp/gone"
# The iOS upload (#990) is pinned the same way.
imutate() { # imutate <out> <sed expression>: edits only inside the ios-screenshots step
  sed "/name: ios-screenshots/,/retention-days/ $2" "$wf" >"$1"
  if cmp -s "$wf" "$1"; then echo "FAIL mutation changed nothing" >&2; fail=1; fi
}
imutate "$tmp/idir" 's#ios-screenshots/\*\.png#ios-screenshots/#'
expect fail "mutation: the whole iOS directory" "$tmp/idir"
imutate "$tmp/iglob" 's#path: .*#path: ${{ runner.temp }}/*#'
expect fail "mutation: a wider iOS glob" "$tmp/iglob"
imutate "$tmp/imulti" 's#path: .*#path: |\n            ${{ runner.temp }}/ios-screenshots/*.png\n            player/mobile/.env#'
expect fail "mutation: an extra file in the iOS upload" "$tmp/imulti"
grep -v 'name: ios-screenshots' "$wf" >"$tmp/igone"
expect fail "mutation: the iOS upload is missing" "$tmp/igone"
# #1004: the stale-shot guard is pinned too.
sed '/Check the iOS screenshots are all from this run/,+2 d' "$wf" >"$tmp/ifresh"
expect fail "mutation: the iOS freshness check is removed" "$tmp/ifresh"
sed '/Mark the start of the iOS test run/,+1 d' "$wf" >"$tmp/imark"
expect fail "mutation: the iOS run-start marker is removed" "$tmp/imark"
sed "s#if: always() && steps.ios_fresh.outcome != 'failure'#if: always()#" "$wf" >"$tmp/igate"
expect fail "mutation: the iOS upload is not gated on the check" "$tmp/igate"
sed 's#id: ios_fresh#id: other#' "$wf" >"$tmp/iid"
expect fail "mutation: the iOS check loses its id" "$tmp/iid"
# Marker step moved after xcodebuild: delete it and re-append it at the end of the file's ios steps (after the upload).
sed '/Mark the start of the iOS test run/,+1 d' "$wf" >"$tmp/imove"
sed -i "/Verify the built app (plists/i\\      - name: Mark the start of the iOS test run\n        run: touch \"\$RUNNER_TEMP/ios-run-start\"" "$tmp/imove"
expect fail "mutation: the iOS marker comes after xcodebuild" "$tmp/imove"
# The freshness check moved after the upload.
sed '/Check the iOS screenshots are all from this run/,+3 d' "$wf" >"$tmp/iorder"
sed -i "/Verify the built app (plists/i\\      - name: Check the iOS screenshots are all from this run\n        id: ios_fresh\n        if: always()\n        run: true" "$tmp/iorder"
expect fail "mutation: the iOS check comes after the upload" "$tmp/iorder"
exit "$fail"
