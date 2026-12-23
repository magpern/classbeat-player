#!/usr/bin/env bash
# Writes per-lane change flags to $GITHUB_OUTPUT (or stdout when unset).
# Env: EVENT (pull_request|push), PR_HEAD_SHA (PR head), BEFORE_SHA (push before), HEAD_SHA; after a changed base
# also BASE_CHANGED=true, BASE_SHA and BASE_REF (the new base).
# Anything unknown (new branch, all-zero before, missing commit, a pull request's HEAD_SHA that is not the merge
# of PR_HEAD_SHA) counts as "everything changed".
#
# A pull request is judged by its own changes (#1210): HEAD_SHA is GitHub's merge commit of the pull request into
# its base branch, and its first parent is the tip of that branch the merge was made with. The difference between
# those two is exactly what the pull request changes in what CI checks out. The base commit named in the event can
# be older than that tip, and comparing with it counted what other pull requests had merged in between.
# A push compares the two tips.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
head="${HEAD_SHA:-HEAD}"
base=""
case "${EVENT-}" in
  pull_request)
    # "<merge> <first parent> <second parent>", and the second parent is the pull request's head.
    read -r -a commits <<<"$(git rev-list --parents -n 1 "$head" 2>/dev/null || true)"
    if [ "${#commits[@]}" -eq 3 ] && [ "${commits[2]}" = "${PR_HEAD_SHA-}" ]; then
      base="${commits[1]}"
    else
      echo "detect-changes: $head is not a merge commit of the pull request's head, so everything counts as changed" >&2
    fi
    ;;
  push) base="${BEFORE_SHA-}" ;;
  *) ;;
esac

# After a changed base the merge commit must be one with the new base: its first parent holds the base commit of
# the event and is on the new base branch. Otherwise the jobs would test the old merge, so the run fails.
if [ "${EVENT-}" = pull_request ] && [ "${BASE_CHANGED-}" = true ]; then
  if [ -z "$base" ] || ! git merge-base --is-ancestor "${BASE_SHA-}" "$base" 2>/dev/null ||
    ! git merge-base --is-ancestor "$base" "refs/remotes/origin/${BASE_REF-}" 2>/dev/null; then
    echo "detect-changes: $head is not the merge with the new base; push a commit to run CI again" >&2
    exit 1
  fi
fi

all=0
files=""
if [ -z "$base" ] || [[ "$base" =~ ^0+$ ]] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  all=1
else
  # --no-renames lists both paths of a rename, so moving web/a.ts to docs/a.ts is not docs-only (#438).
  # core.quotepath=false: a non-ASCII name is listed as it is, not quoted, or it would look like an unknown path.
  files="$(git -c core.quotepath=false diff --no-renames --name-only "$base" "$head" 2>/dev/null)" || all=1
fi

# A change that touches only documentation runs no tests (issue #435, owner 2026-11-14): every
# changed path is under docs/ (including docs/design/ and its mock-ups) or is a root *.md file.
# Then every flag below is false. `code` says that something other than documentation changed; it
# gates the script tests, deploy-file tests and shellcheck in repo-checks. scripts/check-repo.sh
# (the never-commit guard) and the pr-title check do not depend on it and always run.
docs_only=0
if [ "$all" -eq 0 ] && [ -n "$files" ] && ! grep -Evq '^(docs/|[^/]+\.md$)' <<<"$files"; then
  docs_only=1
fi

# Three things beyond the path rules below make a flag true (issues #1166, #1194), all failing closed:
# (The greps read here-strings, not pipes: under pipefail, grep -q leaving early fails a pipeline on a long list.)
#  - Shared code. A package also uses files outside its own folder (the phone app imports player/app/src/core and
#    web/src, the web tests read player/ and backend/ sources, the scene reads web/src/design, ...). The list is
#    found from the source by scripts/shared-imports.mjs, not written by hand, and a change to any file a package
#    uses turns on that package's flags, here in `shared`. If the script fails, everything counts as changed.
#  - A script. The jobs that run a changed script are found from the workflow file itself (scripts/workflow-scripts.mjs,
#    called by shared-imports.mjs, #1194), so a new use of a script needs no rule here.
#  - A path nobody knows. Only the top-level folders and root files in $known have a rule; a change to anything else
#    (a new top-level folder, a root file such as package.json) turns on every flag, so a new package or a moved one
#    is never silently skipped.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
shared=""
known='^(backend/|schema/|web/|player/|docs/|scripts/|docker/|\.github/|\.claude/|[^/]+\.md$|\.gitignore$|\.gitattributes$)'
if [ "$all" -eq 0 ] && [ "$docs_only" -eq 0 ] && [ -n "$files" ]; then
  if grep -Evq "$known" <<<"$files"; then
    all=1
  # The scan's errors stay in the log. An exit of 0 with no "shared:" line is a failure too.
  elif ! shared="$(node "$here/shared-imports.mjs" --affected <<<"$files")" || [[ "$shared" != shared:* ]]; then
    echo "detect-changes: shared-imports.mjs failed, so everything counts as changed" >&2
    all=1
  fi
fi

flag() { # flag <name> <extended regex>
  if [ "$docs_only" -eq 1 ]; then
    echo "$1=false" >>"$out"
  elif [ "$all" -eq 1 ] || [[ " $shared " == *" $1 "* ]] || grep -Eq "$2" <<<"$files"; then
    echo "$1=true" >>"$out"
  else
    echo "$1=false" >>"$out"
  fi
}

# A workflow change also runs the backend, schema and player jobs, so a change to CI itself is exercised.
# The backend also depends on schema/ (the class format and the path dependency schema/python).
flag backend '^(backend/|schema/|\.github/workflows/)'
flag schema '^(schema/|\.github/workflows/)'
# The scene reads files outside player/: web/src/design/tokens.css (player/scene/render/tools/tokens-file.ts and
# test/tokens-light.test.ts read it) and web/src/design/fonts/ (player/scene/render/build.mjs copies both into the demo).
# A change to only those files must run the scene tests, or main can go red unseen (#579).
# The player reads schema/ (class-format examples, generated types), so a schema-only change runs it (#702).
# The player's room window bundles the plain 2D screen: player/app/src/renderer/room.ts imports web/src/main.ts
# (so all of web/src/), player/app/test/shots/room-page.ts imports web/src/fixtures/, and room-measure.ts imports
# web/test/spec/page/{collect,ink}.js. A change to any of those must run the player job (#579).
flag player '^(player/|schema/|\.github/workflows/|scripts/package-desktop\.sh|web/src/|web/test/spec/page/)'
# The Android spike's APK bundles the scene demo (player/scene/render) and its tokens.css and fonts, so a change
# there rebuilds it too (#558, #579).
flag android '^(player/spikes/android-follower/|player/scene/render/|web/src/design/(tokens\.css|fonts/)|\.github/workflows/)'
# The scene's browser shots (`npm run test:shots`, its own CI job, #644) render the scene sources, the demo, the
# tools and the tokens and fonts the demo copies in. A change to any of them, or to the workflow, runs every shot.
flag scene_shots '^(player/scene/|web/src/design/(tokens\.css|fonts/)|\.github/workflows/)'
# The phone and tablet app (player/mobile/, ADR 0011 section 8, #629): its own job builds the APK. Only its own
# files and the workflow (so a CI change is exercised) run it; the player flag already covers player/mobile/ for
# the Node tests.
flag mobile '^(player/mobile/|\.github/workflows/)'
# The web tests also read files outside web/: the design specs and mock-ups under docs/design/
# (docs/design/mockups/tokens.css is compared with web/src/design/tokens.css, the checks are ported
# from docs/design/mockups/*.js), the live-session schema and examples under schema/live/, and
# backend/src/player_backend/request_policy.py (the fake's CSP is checked against it).
# web/test/unit/companion-fake-headers.test.ts reads backend/tests/test_control_page.py (the
# control page's header table), so a backend PR that changes only that file must run the web job (#347).
# web/test/lib/rider-policy.ts and its control equivalent read backend/src/player_backend/
# rider_page_policy.py and control_page_policy.py, so a backend-only change to either runs the web job (#375).
# The browser page imports player/app/src/core/clock/{clock,plan,view}.ts, the shared clock surface, so a
# change to any of those three files runs the web job (ADR 0008 section 4, #391). The rest of core/clock/ is not shared.
# It also imports player/scene/model/src/flash-marks.ts, the pure flash scheduler (#604), which the backend image's
# web stage copies by name; a change to that one file runs the web job.
# A change there must run the whole web job, or main can go red unseen (issue #268).
# docs/design/ is NOT in the list any more (issue #435, owner 2026-11-14): documentation alone runs no
# tests. A mismatch between a mock-up or spec in docs/design/ (for example mockups/tokens.css) and the
# product, which #268 would have caught in the pull request that changed it, now shows on the next
# change that touches web/ (or another file below). A pull request that changes docs/design/ together
# with other code still runs whatever that code needs, but not web only because of docs/design/.
# player/app/src/core/** and schema/generated/ts are already covered by the drift-only step,
# through the player and schema flags.
flag web '^(web/|schema/live/|backend/src/player_backend/request_policy\.py$|backend/src/player_backend/(rider|control)_page_policy\.py$|backend/tests/test_control_page\.py$|player/app/src/core/clock/(clock|plan|view)\.ts$|player/scene/model/src/flash-marks\.ts$)'
# The web job's static checks (lint, types, build, unit tests); `web` also runs the spec shards. A change under web/
# runs both, so this flag matters for what the web unit tests read from elsewhere (shared above, #1166).
flag web_static '^web/'
# Something other than documentation changed (a docs-only change sets every flag false, above).
# An empty diff with a known base (an empty or rebased-away change) fails safe: code is true, so the
# script tests and shellcheck run as before (#438).
if [ -z "$files" ]; then echo "code=true" >>"$out"; else flag code '.'; fi
# Plan section 10: player, web, schema, build and packaging scripts, workflow files,
# dependency manifests and lockfiles.
flag desktop '^(player/|web/|schema/|scripts/(build|package|release)[^/]*|\.github/workflows/|(.*/)?(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.toml|Cargo\.lock|pyproject\.toml|uv\.lock|requirements[^/]*\.txt))'
# docs/design/scene.md is the one documentation file with a test: player/scene/model/test/spec-tables.test.ts
# parses its energy and quality tables (#527). A change to it runs the node-packages job even when it is
# the only thing that changed. This is not part of the docs-only rule above, so it is set apart from flag():
# every other documentation change still runs no tests (#437). An unknown base counts as everything.
if [ "$all" -eq 1 ] || grep -Fxq 'docs/design/scene.md' <<<"$files"; then
  echo "scene_spec=true" >>"$out"
else
  echo "scene_spec=false" >>"$out"
fi
