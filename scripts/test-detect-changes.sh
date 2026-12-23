#!/usr/bin/env bash
# Tests detect-changes.sh on synthetic commits in a temporary repository.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp" "$tmp.out" "$tmp.lanes" "$tmp.shallow"' EXIT
fail=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$2] got [$3]" >&2; fail=1; fi
}

cd "$tmp"
git init -q -b main .
git config user.email t@example.com
git config user.name t
git config commit.gpgsign false
commit() { # commit <path>
  mkdir -p "$(dirname "$1")"
  echo "$RANDOM" >"$1"
  git add -A
  git commit -qm "change $1"
}
detect() { # detect <output file> <event> <before> <head>: the pull request's head is the head's second parent
  GITHUB_OUTPUT="$1" EVENT="$2" BEFORE_SHA="$3" HEAD_SHA="$4" \
    PR_HEAD_SHA="$(git rev-parse -q --verify "$4^2" || git rev-parse "$4")" bash "$here/detect-changes.sh"
}
mergeof() { # mergeof <base> <branch head>: the merge commit GitHub makes for a pull request (base first)
  git commit-tree -p "$1" -p "$2" -m "merge $2 into $1" "$(git merge-tree --write-tree "$1" "$2")"
}
flags() { # flags <event> <base> <head>: the true flags, space separated
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  { grep '=true' "$o" | grep -v '^code=' | grep -v '^scene_spec=' | grep -v '^scene_shots=' | grep -v '^web_static=' || true; } | sed 's/=true//' | tr '\n' ' ' | sed 's/ $//'
}
codeflag() { # codeflag <event> <base> <head>: the `code` output (true or false)
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  grep '^code=' "$o" | sed 's/^code=//'
}

staticfn() { # staticfn <event> <base> <head>: the `web_static` output (true or false)
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  grep '^web_static=' "$o" | sed 's/^web_static=//'
}

scenefn() { # scenefn <event> <base> <head>: the `scene_spec` output (true or false)
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  grep '^scene_spec=' "$o" | sed 's/^scene_spec=//'
}

commit README.md
fork="$(git rev-parse HEAD)"
git checkout -q -b feature
commit player/a.txt
feature="$(git rev-parse HEAD)"
git checkout -q main
commit web/b.txt
main_tip="$(git rev-parse HEAD)"

check "a pull request behind main runs only what it changes (main's own web change is ignored)" "player desktop" "$(flags pull_request - "$(mergeof "$main_tip" "$feature")")"
check "push compares the two tips" "player desktop" "$(flags push "$fork" "$feature")"
check "push of web only" "web desktop" "$(flags push "$fork" "$main_tip")"
check "all-zero before means everything" "backend schema player android mobile web desktop" "$(flags push 0000000000000000000000000000000000000000 "$feature")"
check "a pull request's head that is no merge commit means everything" "backend schema player android mobile web desktop" "$(flags pull_request - "$feature" 2>/dev/null)"
commit scripts/other.sh
check "unrelated file sets no flag" "" "$(flags push "$main_tip" HEAD)"
commit schema/class-format/v1/x.json
check "schema change runs backend, schema, player and desktop (#702)" "backend schema player desktop" "$(flags push "$(git rev-parse HEAD~1)" HEAD)"
before_wf="$(git rev-parse HEAD)"
commit .github/workflows/ci.yml
check "workflow change runs backend, schema, player and desktop" "backend schema player android mobile desktop" "$(flags push "$before_wf" HEAD)"
before_tok="$(git rev-parse HEAD)"
commit docs/design/mockups/tokens.css
check "design token mock-up change alone runs nothing (documentation only, #435)" "" "$(flags push "$before_tok" HEAD)"
check "documentation only: the code flag is false" "false" "$(codeflag push "$before_tok" HEAD)"
before_docs="$(git rev-parse HEAD)"
commit docs/plan.md
commit docs/design/room-2d.md
commit docs/design/package.json
commit AGENTS.md
check "docs/, docs/design/ and root *.md together run nothing (even a package.json under docs/)" "" "$(flags push "$before_docs" HEAD)"
check "several documentation files: the code flag is false" "false" "$(codeflag push "$before_docs" HEAD)"
check "a pull request of documentation only runs nothing" "" "$(flags pull_request - "$(mergeof "$before_docs" HEAD)")"
commit web/src/x.ts
check "documentation plus one web file runs web, player and desktop" "player web desktop" "$(flags push "$before_docs" HEAD)"
check "documentation plus one web file: the code flag is true" "true" "$(codeflag push "$before_docs" HEAD)"
before_rootmd="$(git rev-parse HEAD)"
commit README.md
check "a root *.md only runs nothing" "" "$(flags push "$before_rootmd" HEAD)"
before_sub="$(git rev-parse HEAD)"
git mv web/src/x.ts docs/moved.ts
git commit -qm "move a web file into docs"
check "moving a web file into docs is not docs-only (--no-renames lists both paths)" "player web desktop" "$(flags push "$before_sub" HEAD)"
check "a rename out of web: the code flag is true" "true" "$(codeflag push "$before_sub" HEAD)"
git commit -q --allow-empty -m "empty"
check "an empty diff with a known base: the code flag fails safe (true)" "true" "$(codeflag push HEAD HEAD)"
check "an empty diff sets no other flag" "" "$(flags push HEAD HEAD)"
commit web/notes.md
check "a *.md below web/ is not documentation: it runs web, player and desktop (the range includes the moved web/src file)" "player web desktop" "$(flags push "$before_sub" HEAD)"
check "an unknown base still runs everything (the code flag too)" "true" "$(codeflag push deadbeefdeadbeefdeadbeefdeadbeefdeadbeef HEAD)"
before_tok="$(git rev-parse HEAD)"
before_live="$(git rev-parse HEAD)"
commit schema/live/v1/examples/x.json
check "live schema example change runs backend, schema, player, web and desktop" "backend schema player web desktop" "$(flags push "$before_live" HEAD)"
before_pol="$(git rev-parse HEAD)"
commit backend/src/player_backend/request_policy.py
check "request policy change runs backend and web" "backend web" "$(flags push "$before_pol" HEAD)"
before_ctl="$(git rev-parse HEAD)"
commit backend/tests/test_control_page.py
check "control page test change runs backend and web" "backend web" "$(flags push "$before_ctl" HEAD)"
before_rp="$(git rev-parse HEAD)"
commit backend/src/player_backend/rider_page_policy.py
check "rider page policy change runs backend and web" "backend web" "$(flags push "$before_rp" HEAD)"
before_cp="$(git rev-parse HEAD)"
commit backend/src/player_backend/control_page_policy.py
check "control page policy change runs backend and web" "backend web" "$(flags push "$before_cp" HEAD)"
commit backend/src/player_backend/other_page_policy.py
check "another backend source file runs backend only" "backend" "$(flags push "$(git rev-parse HEAD~1)" HEAD)"
commit backend/tests/test_other.py
check "other backend test runs backend only" "backend" "$(flags push "$(git rev-parse HEAD~1)" HEAD)"

for f in clock plan view; do
  before_clk="$(git rev-parse HEAD)"
  commit "player/app/src/core/clock/$f.ts"
  check "shared clock surface $f.ts runs player, web and desktop" "player web desktop" "$(flags push "$before_clk" HEAD)"
done
before_clk="$(git rev-parse HEAD)"
commit player/scene/model/src/flash-marks.ts
check "the flash scheduler flash-marks.ts runs player, web and desktop (#604)" "player web desktop" "$(flags push "$before_clk" HEAD)"
before_clk="$(git rev-parse HEAD)"
commit player/scene/model/src/other.ts
check "another player/scene file runs player and desktop only (#604)" "player desktop" "$(flags push "$before_clk" HEAD)"
before_clk="$(git rev-parse HEAD)"
commit player/app/src/core/clock/apply.ts
check "another core/clock file runs player and desktop only" "player desktop" "$(flags push "$before_clk" HEAD)"
before_clk="$(git rev-parse HEAD)"
commit player/app/src/core/other.ts
check "another player file runs player and desktop only" "player desktop" "$(flags push "$before_clk" HEAD)"

before_android="$(git rev-parse HEAD)"
commit player/spikes/android-follower/app/x.kt
check "an Android spike change runs player, android and desktop (#558)" "player android desktop" "$(flags push "$before_android" HEAD)"
before_android="$(git rev-parse HEAD)"
commit player/scene/render/src/z.ts
check "a scene render change also runs android (the APK bundles it)" "player android desktop" "$(flags push "$before_android" HEAD)"

before_mob="$(git rev-parse HEAD)"
commit player/mobile/android/app/x.kt
check "a player/mobile change runs player, mobile and desktop (#629)" "player mobile desktop" "$(flags push "$before_mob" HEAD)"
before_mob="$(git rev-parse HEAD)"
commit player/mobile/test/shots/room.shots.ts
check "a player/mobile/test/shots change runs the mobile job (#875)" "player mobile desktop" "$(flags push "$before_mob" HEAD)"
before_mob="$(git rev-parse HEAD)"
commit player/app/src/core/y.ts
check "a change outside player/mobile does not run the mobile job (#629)" "player desktop" "$(flags push "$before_mob" HEAD)"
before_mob="$(git rev-parse HEAD)"
commit web/src/design/tokens.css
check "web tokens.css does not run the mobile job (#629)" "player android web desktop" "$(flags push "$before_mob" HEAD)"
before_mob="$(git rev-parse HEAD)"
commit docs/design/z.md
check "documentation only does not run the mobile job (#629)" "" "$(flags push "$before_mob" HEAD)"

before_tok="$(git rev-parse HEAD)"
commit web/src/design/tokens.css
check "web tokens.css alone runs the scene tests: web, player, android and desktop (#579)" "player android web desktop" "$(flags push "$before_tok" HEAD)"
before_tok="$(git rev-parse HEAD)"
commit web/src/design/fonts/x.woff2
check "a web design font alone runs player and android too (#579)" "player android web desktop" "$(flags push "$before_tok" HEAD)"
before_tok="$(git rev-parse HEAD)"
commit web/src/design/other.css
check "another web/src file runs player (the room window bundles it) but not android (#579)" "player web desktop" "$(flags push "$before_tok" HEAD)"
before_tok="$(git rev-parse HEAD)"
commit web/test/spec/page/ink.js
check "web/test/spec/page (read by the player's shots) runs player (#579)" "player web desktop" "$(flags push "$before_tok" HEAD)"
before_tok="$(git rev-parse HEAD)"
commit web/test/spec/other/x.js
check "other web test files do not run player (#579)" "web desktop" "$(flags push "$before_tok" HEAD)"

before_scene="$(git rev-parse HEAD)"
commit docs/design/scene.md
check "docs/design/scene.md alone sets scene_spec (#527)" "true" "$(scenefn push "$before_scene" HEAD)"
check "docs/design/scene.md alone sets no lane flag" "" "$(flags push "$before_scene" HEAD)"
check "docs/design/scene.md alone: the code flag is false" "false" "$(codeflag push "$before_scene" HEAD)"
before_scene="$(git rev-parse HEAD)"
commit docs/design/room-2d.md
check "another docs/design file does not set scene_spec" "false" "$(scenefn push "$before_scene" HEAD)"
before_scene="$(git rev-parse HEAD)"
commit docs/design/scene.md.bak
check "a path that only starts like scene.md does not set scene_spec" "false" "$(scenefn push "$before_scene" HEAD)"
check "an unknown base sets scene_spec" "true" "$(scenefn push deadbeefdeadbeefdeadbeefdeadbeefdeadbeef HEAD)"
before_scene="$(git rev-parse HEAD)"
commit web/src/y.ts
check "a web change alone does not set scene_spec" "false" "$(scenefn push "$before_scene" HEAD)"

# scene_shots (#644): the scene's browser shots run for the scene, its tokens and fonts, and the workflow.
shotsfn() { # shotsfn <event> <base> <head>: the `scene_shots` output (true or false)
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  grep '^scene_shots=' "$o" | sed 's/^scene_shots=//'
}
b="$(git rev-parse HEAD)"; commit player/scene/render/src/x.ts
check "a scene change runs the shots (#644)" "true" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit web/src/design/tokens.css
check "tokens.css runs the shots (#644)" "true" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit web/src/design/fonts/f.woff2
check "a design font runs the shots (#644)" "true" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit .github/workflows/ci.yml
check "a workflow change runs the shots (#644)" "true" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit player/app/src/x.ts
check "a change outside the scene does not run the shots (#644)" "false" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit player/mobile/x.ts
check "player/mobile does not run the shots (#644)" "false" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit web/src/y2.ts
check "another web file does not run the shots (#644)" "false" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; commit docs/design/scene.md
check "docs alone do not run the shots (#644)" "false" "$(shotsfn push "$b" HEAD)"
check "an unknown base runs the shots (#644)" "true" "$(shotsfn push deadbeefdeadbeefdeadbeefdeadbeefdeadbeef HEAD)"

# A pull request is judged by its own changes, also when main has moved (#1210). A repository of its own: one change
# per lane on a branch, while main gets changes of other lanes after the branch point and after the event's base commit.
lanes="$tmp.lanes"
git init -q -b main "$lanes"
cd "$lanes"
git config user.email t@example.com
git config user.name t
git config commit.gpgsign false
outputs() { # outputs <event> <before> <head>: every output that is true, `code` and the narrow flags included
  local o="$tmp.out"
  : >"$o"
  detect "$o" "$@"
  sorted "$o"
}
sorted() { { grep '=true' "$1" || true; } | sed 's/=true//' | sort | tr '\n' ' ' | sed 's/ $//'; }
words() { tr ' ' '\n' <<<"$1" | sed '/^$/d' | sort | tr '\n' ' ' | sed 's/ $//'; }
commit README.md
old_base="$(git rev-parse HEAD)"
# What main gained after the branch point: every lane, so a comparison with an older commit would turn on everything.
for p in backend/m.py schema/m.json player/scene/render/m.ts player/mobile/m.ts web/m.ts .github/workflows/m.yml docs/m.md; do
  commit "$p"
done
main_now="$(git rev-parse HEAD)"
lane() { # lane <name> <path> <the outputs that are true>
  local branch merge
  git checkout -q --detach "$old_base"
  commit "$2"
  branch="$(git rev-parse HEAD)"
  merge="$(mergeof "$main_now" "$branch")"
  check "$1: a pull request behind main runs its own jobs" "$(words "$3")" "$(outputs pull_request "$old_base" "$merge")"
  git checkout -q --detach "$main_now"
  commit "$2"
  check "$1: the same change pushed to main runs the same jobs" "$(words "$3")" "$(outputs push "$main_now" HEAD)"
}
lane "contract lane" schema/x.json "backend schema player desktop code"
lane "backend lane" backend/src/x.py "backend code"
lane "player lane" player/app/src/main/x.ts "player desktop code"
lane "player lane, phone app" player/mobile/src/x.ts "player mobile desktop code"
lane "screens lane" web/src/x.ts "player web web_static desktop code"
lane "scene lane" player/scene/render/src/x.ts "player android desktop code scene_shots"
lane "infra lane, deploy files" docker/x.yml "code"
lane "infra lane, a script no job runs" scripts/x.sh "code"
lane "infra lane, a workflow" .github/workflows/ci.yml "backend schema player android mobile desktop code scene_shots"
lane "docs lane" docs/adr/x.md ""
lane "docs lane, a root document" AGENTS.md ""
lane "docs lane, the scene spec with a test" docs/design/scene.md "scene_spec"

# The scene spec is the one document with a test. A pull request behind a main that changed it does not run that test.
git checkout -q --detach "$main_now"
commit docs/design/scene.md
spec_main="$(git rev-parse HEAD)"
git checkout -q --detach "$old_base"
commit docs/adr/z.md
check "a docs pull request behind a main that changed the scene spec runs nothing" "" \
  "$(outputs pull_request "$old_base" "$(mergeof "$spec_main" "$(git rev-parse HEAD)")")"

# Anything that cannot be worked out runs everything.
everything="backend schema player android mobile web web_static desktop code scene_spec scene_shots"
git checkout -q --detach "$old_base"
commit docs/adr/y.md
branch="$(git rev-parse HEAD)"
merge="$(mergeof "$main_now" "$branch")"
prcheck() { # prcheck <what> <PR_HEAD_SHA> <HEAD_SHA>
  local o="$tmp.out"
  : >"$o"
  GITHUB_OUTPUT="$o" EVENT=pull_request PR_HEAD_SHA="$2" HEAD_SHA="$3" bash "$here/detect-changes.sh" 2>/dev/null
  check "$1 runs everything" "$(words "$everything")" "$(sorted "$o")"
}
prcheck "a head that is one ordinary commit" "$branch" "$branch"
prcheck "a merge commit of another head" "$old_base" "$merge"
prcheck "no pull request head in the event" "" "$merge"
prcheck "a head that is not in the clone" "$branch" deadbeefdeadbeefdeadbeefdeadbeefdeadbeef
prcheck "a merge commit with three parents" "$branch" "$(git commit-tree -p "$main_now" -p "$branch" -p "$old_base" -m octopus "$merge^{tree}")"
git clone -q --depth 1 "file://$lanes" "$tmp.shallow" 2>/dev/null
(
  cd "$tmp.shallow"
  git fetch -q --depth 1 origin "$(git -C "$lanes" rev-parse main)"
  prcheck "a shallow clone, where the merge commit has no parents," "$branch" HEAD
  exit "$fail"
) || fail=1
cd "$tmp"

# What the workflow gives the script.
detect_env="$(awk '/- id: detect/{on=1;next} on&&/run:/{on=0} on' "$here/../.github/workflows/ci.yml" | sed 's/^ *//;s/\r$//')"
cd "$lanes"
# A failed diff runs everything: the head of a push is not in the clone.
o="$tmp.out"
: >"$o"
GITHUB_OUTPUT="$o" EVENT=push BEFORE_SHA="$main_now" HEAD_SHA=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef bash "$here/detect-changes.sh" 2>/dev/null
check "a diff that fails runs everything" "$(words "$everything")" "$(sorted "$o")"

# After a changed base, a merge commit that is not one with the new base fails the run.
git update-ref refs/remotes/origin/main "$main_now"
git checkout -q --detach "$old_base"
commit docs/adr/w.md
other_head="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/other "$other_head"
based() { # based <what> <expected: ok|fails> <merge> <BASE_SHA> <BASE_REF>
  local got=ok
  GITHUB_OUTPUT="$tmp.out" EVENT=pull_request BASE_CHANGED=true BASE_SHA="$4" BASE_REF="$5" PR_HEAD_SHA="$branch" HEAD_SHA="$3" \
    bash "$here/detect-changes.sh" >/dev/null 2>&1 || got=fails
  check "a changed base: $1" "$2" "$got"
}
based "the merge with the new base" ok "$merge" "$main_now" main
based "the merge with a base that has moved on since the event" ok "$merge" "$old_base" main
based "the merge with the old base" fails "$(mergeof "$old_base" "$branch")" "$main_now" main
based "a merge with a commit that is not on the new base" fails "$merge" "$old_base" other
based "no merge commit" fails "$branch" "$main_now" main
based "no base commit in the event" fails "$merge" "" main

cd "$tmp"

# A changed base runs CI again; an edit of the title or text leaves the result of `ci` alone.
workflow="$here/../.github/workflows/ci.yml"
text="(github.event.action == 'edited' && !github.event.changes.base)"
check "ci.yml: an edit is among the events" "1" "$(grep -cxF '    types: [opened, synchronize, reopened, edited]' "$workflow")"
check "ci.yml: an edit of the title or text starts no job but pr-title and the renamed gate" "1" \
  "$(grep -cxF "    if: github.event.action != 'edited' || github.event.changes.base" "$workflow")"
check "ci.yml: the gate is called ci except for an edit of the title or text" "1" \
  "$(grep -cxF "    name: \${{ $text && 'text edit, nothing tested' || 'ci' }}" "$workflow")"

# shellcheck disable=SC2016 # the workflow's ${{ }} expressions, as text
check "ci.yml: what the detect step gets" \
  "$(printf '%s\n' 'env:' 'EVENT: ${{ github.event_name }}' 'PR_HEAD_SHA: ${{ github.event.pull_request.head.sha }}' 'BEFORE_SHA: ${{ github.event.before }}' 'HEAD_SHA: ${{ github.sha }}' 'BASE_CHANGED: ${{ github.event.changes.base != null }}' 'BASE_SHA: ${{ github.event.pull_request.base.sha }}' 'BASE_REF: ${{ github.event.pull_request.base.ref }}')" \
  "$detect_env"

# No run on main is cancelled or replaced (#1166): a push has a group per commit, only pull requests cancel.
workflow="$here/../.github/workflows/ci.yml"
concurrency="$(awk '/^concurrency:/{on=1;next} on&&/^[^ ]/{on=0} on' "$workflow" | sed 's/^ *//;s/\r$//')"
# shellcheck disable=SC2016 # the workflow's ${{ }} expressions, as text
check "ci.yml: each push to main and each title or text edit has its own concurrency group, and only a pull request's run is cancelled" \
  "$(printf '%s\n' "group: ci-\${{ github.event.pull_request.number || github.sha }}\${{ (github.event.action == 'edited' && !github.event.changes.base) && format('-text-{0}', github.run_id) || '' }}" "cancel-in-progress: \${{ github.event_name == 'pull_request' }}")" \
  "$concurrency"
check "ci.yml: no job has a concurrency group of its own" "0" "$(grep -cE '^ +concurrency:' "$workflow" || true)"

# Shared code (#1166): the real tree, copied into a temporary repository, so the scan reads the real imports.
if node --test "$here/test-shared-imports.mjs" >"$tmp.node" 2>&1; then
  echo "ok   shared-imports.mjs tests"
else
  echo "FAIL shared-imports.mjs tests" >&2
  tail -30 "$tmp.node" >&2
  fail=1
fi
rm -f "$tmp.node"
real="$tmp/real"
mkdir "$real"
(cd "$here/.." && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf -) | tar -xf - -C "$real"
cd "$real"
rm -rf .git
git init -q -b main .
git config user.email t@example.com
git config user.name t
git config commit.gpgsign false
git add -A
git commit -qm "the tree"
changed() { # changed <path>...: commit a change to each path (a new line, so the file differs)
  local f
  for f in "$@"; do echo "// $RANDOM" >>"$f"; done
  git add -A
  git commit -qm "change $*"
}
has() { # has <what> <flags> <flag>...: every flag is among the flags
  local what="$1" raw="$2" got=" $2 " f
  shift 2
  for f in "$@"; do
    case "$got" in *" $f "*) echo "ok   $what: $f" ;; *) echo "FAIL $what: $f missing from [$raw]" >&2; fail=1 ;; esac
  done
}
b="$(git rev-parse HEAD)"; changed player/app/src/core/player-reducers.ts
has "player-reducers.ts, which the phone app imports, runs the mobile job (#1166)" "$(flags push "$b" HEAD)" mobile player
b="$(git rev-parse HEAD)"; changed web/src/rider/core/join.ts
has "a web file the phone app imports runs the mobile job (#1166)" "$(flags push "$b" HEAD)" mobile web
b="$(git rev-parse HEAD)"; changed player/app/src/core/format.ts
check "a player file the web unit tests read runs the web static checks but not the spec shards (#1166)" "true false" "$(staticfn push "$b" HEAD) $(flags push "$b" HEAD | grep -qw web && echo true || echo false)"
b="$(git rev-parse HEAD)"; changed schema/generated/ts/class.d.ts
has "the generated class types run the mobile and android jobs (#1166)" "$(flags push "$b" HEAD)" mobile android schema backend
b="$(git rev-parse HEAD)"; changed web/src/room/mix-words.ts
has "a file the Android spike's scene demo uses runs the android job (#1166)" "$(flags push "$b" HEAD)" android web
check "and the scene's browser shots (#1166)" "true" "$(shotsfn push "$b" HEAD)"
b="$(git rev-parse HEAD)"; changed player/scene/model/src/frame.ts
has "the scene model is bundled into the Android spike (#1166)" "$(flags push "$b" HEAD)" android player
b="$(git rev-parse HEAD)"; changed docker/purge-loop.sh
has "a script the backend tests read runs the backend job (#1166)" "$(flags push "$b" HEAD)" backend
b="$(git rev-parse HEAD)"; changed web/src/site/net/api.ts
check "a web file the phone app does not import does not run it (#1166)" "false" "$(flags push "$b" HEAD | grep -qw mobile && echo true || echo false)"
b="$(git rev-parse HEAD)"; changed docs/design/system.md
check "documentation only still runs nothing (#1166, #435)" "" "$(flags push "$b" HEAD)"

# A script turns on the jobs that run it, found from ci.yml (#1194), and nothing else.
b="$(git rev-parse HEAD)"; changed scripts/gradle-resolve-deps.sh
check "a script of the Android jobs runs them (#1194)" "android mobile" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; changed scripts/watched-run.sh
check "a script that other scripts use runs the jobs of all of them (#1194)" "player android mobile" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; echo "# a comment" >>.github/uv/requirements.txt; git add -A; git commit -qm "the uv version"
check "the uv version runs the jobs that install it (#1194)" "backend schema desktop" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; git rm -q scripts/fetch-electron.sh; git commit -qm "delete a script the jobs still name"
check "a deleted script that a job still names runs it (#1194)" "player" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; changed scripts/worktree.sh
check "a script no job runs sets no flag (#1194)" "" "$(flags push "$b" HEAD)"

# A new import is covered at once, with no list to edit (#1166).
b="$(git rev-parse HEAD)"; changed backend/src/player_backend/live_route_policy.py
check "before the import: the phone app does not use a backend file" "false" "$(flags push "$b" HEAD | grep -qw mobile && echo true || echo false)"
printf 'import "../../../backend/src/player_backend/live_route_policy.py";\n' >player/mobile/src/zz-new-import.ts
git add -A; git commit -qm "the phone app starts to import a backend file"
b="$(git rev-parse HEAD)"; changed backend/src/player_backend/live_route_policy.py
has "after the import: a change to that backend file runs the mobile job (#1166)" "$(flags push "$b" HEAD)" mobile backend

# A deleted file that something still names runs what names it (the importer would break unseen otherwise).
b="$(git rev-parse HEAD)"; git rm -q web/src/room/dom.ts; git commit -qm "delete a file the phone app imports"
has "a deleted file the phone app still imports runs the mobile job (#1166)" "$(flags push "$b" HEAD)" mobile

# A non-ASCII documentation name is still documentation, not an unknown path.
b="$(git rev-parse HEAD)"; echo x >"docs/röst.md" && git add -A && git commit -qm "a non-ASCII document"
check "a document with a non-ASCII name runs nothing (#1166)" "" "$(flags push "$b" HEAD)"

# A scan that does not work runs everything: one that fails, and one that exits 0 without saying anything.
broken="$tmp/broken"
for how in 'process.exit(1);' 'process.exit(0);'; do
  mkdir -p "$broken"
  cp "$here/detect-changes.sh" "$broken/"
  echo "$how" >"$broken/shared-imports.mjs"
  b="$(git rev-parse HEAD)"; changed scripts/other.sh
  saved="$here"; here="$broken"
  check "a scan that ends with $how runs every job (#1166)" "backend schema player android mobile web desktop" "$(flags push "$b" HEAD 2>/dev/null)"
  here="$saved"
  rm -rf "$broken"
done

# A path nobody knows runs every code job (#1166).
b="$(git rev-parse HEAD)"; mkdir -p tools && echo x >tools/a.txt && git add -A && git commit -qm "a new top-level folder"
check "an unknown top-level folder runs every job (#1166)" "backend schema player android mobile web desktop" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; echo '{}' >package.json && git add -A && git commit -qm "a new root file"
check "an unknown root file runs every job (#1166)" "backend schema player android mobile web desktop" "$(flags push "$b" HEAD)"
# On a long list too: a pipe to grep -q would fail here, under pipefail, and skip the rule.
b="$(git rev-parse HEAD)"
mkdir -p 0-new scripts/long
for i in $(seq 1 3000); do : >"scripts/long/a-file-with-a-name-long-enough-to-fill-a-pipe-buffer-$i"; done
echo x >0-new/a.txt && git add -A && git commit -qm "an unknown path first in a long list"
check "an unknown path in a long list runs every job (#1166)" "backend schema player android mobile web desktop" "$(flags push "$b" HEAD)"
b="$(git rev-parse HEAD)"; changed scripts/other.sh
check "a known folder with no rule still runs no job (#1166)" "" "$(flags push "$b" HEAD)"

exit "$fail"
