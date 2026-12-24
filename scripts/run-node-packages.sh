#!/usr/bin/env bash
# Runs `npm ci && npm test` in every package that list-node-packages.sh finds. Electron
# packages run under xvfb-run. Every package's tests run even if an earlier one fails; the exit
# status is non-zero if any failed.
# Usage: run-node-packages.sh [repo-root] [all|install|test] [part job-total]
# CI runs `install` and `test` as two steps (#1182): `install` is `npm ci` in every package and the
# Electron runtime of the Electron ones, and stops at the first failure, so a failed download fails
# that step and no test starts. `test` is `npm test` without the install. `all` (default) does both.
#
# One package is split (#644): player/scene/render's `npm test` ends with `test:shots`, which takes
# a long time in headless Chrome. Here it runs the rest of `npm test` (lint, typecheck, test:unit);
# the CI job `scene-shots` runs `npm run test:shots`, in parts (scripts/scene-parts.mjs), and the `ci` gate
# requires every part whenever the scene changes. The split holds only while the package's `test` script is
# exactly SCENE_TEST below; any other value fails the run, so a step added to it cannot go unrun.
#
# CI also runs `test` in parts side by side (#1210; scripts/node-parts.mjs names them): `rest` is every package,
# but of player/app not its browser shots; `shots-1of2` and `shots-2of2` are those shots, half the files each.
# The split holds only while player/app's `test`, `test:shots` and ci.sh are exactly APP_TEST, APP_SHOTS and
# APP_CI below, with no pre or post hook; any other value fails the part.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="${1:-.}"
mode="${2:-all}"
case "$mode" in all | install | test) ;; *) echo "usage: run-node-packages.sh [repo-root] [all|install|test] [part job-total]" >&2; exit 2 ;; esac
part="${3-}"
if [ -n "$part" ]; then
  [ "$mode" = test ] || { echo "a part is for \`test\` only" >&2; exit 2; }
  node "$here/node-parts.mjs" check "$part" "${4-}" || exit 1
fi
failed=0
n=0
SCENE_DIR=player/scene/render
SCENE_TEST='npm run lint && npm run typecheck && npm run test:unit && npm run test:shots'
SCENE_REST='npm run lint && npm run typecheck && npm run test:unit'
APP_DIR=player/app
APP_TEST='bash ci.sh'
# shellcheck disable=SC2016 # ci.sh's own lines, as text
APP_CI='set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
npm run lint
npm run typecheck
npm run test:unit
npm run test:shots
npm run test:e2e'
APP_SHOTS='npm run build && node --import tsx --import ./test/unit/netguard-preload.ts --test --test-concurrency=1 "test/shots/*.test.ts"'
APP_REST='npm run lint && npm run typecheck && npm run test:unit && npm run test:e2e'
app_found=0

# Whether player/app's test is still what the parts were made from.
app_as_split() {
  # shellcheck disable=SC2016 # JavaScript, not a shell expansion
  [ "$(cd "$root/$APP_DIR" && node -e 'const s = require("./package.json").scripts
      const hooks = ["pretest", "posttest", "pretest:shots", "posttest:shots"].filter((k) => k in s)
      process.stdout.write([s.test, s["test:shots"], ...hooks].join("\n"))' 2>/dev/null)" = "$APP_TEST"$'\n'"$APP_SHOTS" ] &&
    [ "$(tr -d '\r' <"$root/$APP_DIR/ci.sh" 2>/dev/null | grep -Ev '^[[:space:]]*(#|$)')" = "$APP_CI" ]
}

while read -r dir kind; do
  [ -n "$dir" ] || continue
  n=$((n + 1))
  echo "::group::$dir ($kind)"
  if [ "$mode" != test ]; then
    if ! (cd "$root/$dir" && npm ci) ||
      { [ "$kind" = electron ] && ! bash "$here/fetch-electron.sh" "$root/$dir"; }; then
      echo "FAILED: $dir: install" >&2
      echo "::endgroup::"
      exit 1
    fi
  fi
  if [ "$mode" = install ]; then
    echo "::endgroup::"
    continue
  fi
  script='npm test'
  if [[ "$part" == shots-* ]] && [ "$dir" != "$APP_DIR" ]; then
    echo "$dir: runs in the part \`rest\`"
    echo "::endgroup::"
    continue
  fi
  if [ -n "$part" ] && [ "$dir" = "$APP_DIR" ]; then
    app_found=1
    if ! app_as_split; then
      echo "FAILED: $dir: its test, test:shots or ci.sh changed; update APP_TEST, APP_SHOTS, APP_CI and APP_REST here" >&2
      failed=1
      echo "::endgroup::"
      continue
    fi
    if [ "$part" = rest ]; then
      script="$APP_REST"
      echo "$dir: its browser shots run in the shot parts"
    else
      if ! files="$(node "$here/node-parts.mjs" shots "$root" "$part")"; then
        echo "FAILED: $dir: the shot files of $part are not known" >&2
        failed=1
        echo "::endgroup::"
        continue
      fi
      # APP_SHOTS with this part's files in place of the pattern.
      pattern='"test/shots/*.test.ts"'
      script="${APP_SHOTS/"$pattern"/${files//$'\n'/ }}"
      echo "$dir: $part runs ${files//$'\n'/ }"
    fi
  elif [ "$dir" = "$SCENE_DIR" ]; then
    actual="$(cd "$root/$dir" && node -p 'require("./package.json").scripts.test' 2>/dev/null || true)"
    if [ "$actual" = "$SCENE_TEST" ]; then
      script="$SCENE_REST"
      echo "$dir: test:shots runs in the scene-shots job"
    else
      echo "FAILED: $dir: its test script changed; update SCENE_TEST here and the scene-shots job" >&2
      failed=1
      echo "::endgroup::"
      continue
    fi
  fi
  if [ "$kind" = electron ]; then
    cmd=(xvfb-run -a bash -c "$script")
  else
    cmd=(bash -c "$script")
  fi
  if ! (cd "$root/$dir" && "${cmd[@]}"); then
    echo "FAILED: $dir" >&2
    failed=1
  fi
  echo "::endgroup::"
done < <(bash "$here/list-node-packages.sh" "$root")

if [[ "$part" == shots-* ]] && [ "$app_found" -eq 0 ]; then
  echo "FAILED: $part: there is no $APP_DIR package" >&2
  failed=1
fi
echo "ran $n package(s)"
exit "$failed"
