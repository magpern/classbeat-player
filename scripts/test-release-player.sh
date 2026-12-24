#!/usr/bin/env bash
# Tests the desktop player release (issue #760): scripts/check-release-tag.sh against a throwaway
# git repository, scripts/release-player-assets.sh on fake archives, and static checks of
# .github/workflows/release-player.yml (pinned actions, no secrets, least privilege, timeouts,
# nothing published from a pull request, no tag moved or deleted; #783: build needs verify,
# publish's guard is all &&, no pull_request_target, SHA256SUMS and the remote tag checked before
# publishing; #1052: permissions are a per-job allowlist, the site step reads one snapshot of main;
# #1059: the site step is its own job after publish, a job key with a trailing comment is still found).
# #1309: the version of the tag, and the code made from it, are what every build is given;
# #1335: a release stops without a valid server address, and only a release's packages carry one).
# Touches no network.
# The workflow checks are functions that wf_check calls by name, which shellcheck cannot see.
# The patterns quote workflow text such as ${{ github.sha }} and $COMMIT literally.
# shellcheck disable=SC2329,SC2016
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
wf="$root/.github/workflows/release-player.yml"
fail=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

ok() { echo "ok: $*"; }
bad() { echo "FAIL: $*"; fail=1; }

# --- check-release-tag.sh ------------------------------------------------------------------------
repo="$tmp/repo"
git init -q -b main "$repo"
g() { git -C "$repo" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false "$@"; }
g commit -q --allow-empty -m one
first="$(g rev-parse HEAD)"
g commit -q --allow-empty -m two
on_main="$(g rev-parse HEAD)"
g checkout -q -b side
g commit -q --allow-empty -m side
off_main="$(g rev-parse HEAD)"
g checkout -q main

tag_check() { # tag_check <pass|fail> <tag> <commit> [want-version want-prerelease]
  # [want-code]: the Android version code
  local want="$1" tag="$2" commit="$3" rc=0 out="$tmp/out"
  : >"$out"
  (cd "$repo" && GITHUB_OUTPUT="$out" bash "$here/check-release-tag.sh" "$tag" "$commit" main) >/dev/null 2>&1 || rc=$?
  if [ "$want" = pass ]; then
    if [ "$rc" -ne 0 ]; then bad "tag '$tag' refused (expected pass)"; return; fi
    if ! grep -qx "version=$4" "$out" || ! grep -qx "prerelease=$5" "$out" ||
      ! grep -qE "^version_code=${6:-[1-9][0-9]*}$" "$out"; then
      bad "tag '$tag' wrote: $(tr '\n' ' ' <"$out")"
      return
    fi
  elif [ "$rc" -eq 0 ]; then
    bad "tag '$tag' at ${commit:0:7} accepted (expected fail)"
    return
  elif [ -s "$out" ]; then
    bad "tag '$tag' wrote outputs although it failed"
    return
  fi
  ok "tag '$tag' $want"
}

tag_check pass player-v1.2.3 "$on_main" 1.2.3 false
tag_check pass player-v0.1.0 "$first" 0.1.0 false
tag_check pass player-v1.2.3-rc.1 "$on_main" 1.2.3-rc.1 true
tag_check pass player-v2.0.0-alpha "$on_main" 2.0.0-alpha true
tag_check pass player-v1.0.0+build.5 "$on_main" 1.0.0+build.5 false
tag_check pass player-v1.0.0+build-5 "$on_main" 1.0.0+build-5 false
tag_check pass player-v1.0.0-rc.1+b7 "$on_main" 1.0.0-rc.1+b7 true
# The version code (#1309): a pre-release's is one below its release's, and the next version's is higher.
tag_check pass player-v0.0.0-rc.1 "$on_main" 0.0.0-rc.1 true 1
# As the workflow's dry run writes them.
tag_check pass player-v0.0.1-dry-run.g0123456789ab "$on_main" 0.0.1-dry-run.g0123456789ab true 3
tag_check pass player-v0.1.0-rc.1 "$on_main" 0.1.0-rc.1 true 2001
tag_check pass player-v0.1.0 "$on_main" 0.1.0 false 2002
tag_check pass player-v0.1.1-0 "$on_main" 0.1.1-0 true 2003
tag_check pass player-v1.0.0+a-b "$on_main" 1.0.0+a-b false 2000002
tag_check pass player-v999.999.999 "$on_main" 999.999.999 false 2000000000
# Too large for the code, or too long for pairing (40 characters).
tag_check fail player-v0.0.1000 "$on_main"
tag_check fail player-v0.1000.0 "$on_main"
tag_check fail player-v1000.0.0 "$on_main"
tag_check fail player-v18446744073709551617.0.0 "$on_main"
tag_check pass "player-v1.0.0-$(printf 'a%.0s' {1..34})" "$on_main" "1.0.0-$(printf 'a%.0s' {1..34})" true
tag_check fail "player-v1.0.0-$(printf 'a%.0s' {1..35})" "$on_main"
# Not SemVer, or not a player tag.
tag_check fail player-v1.2 "$on_main"
tag_check fail player-v1.2.3.4 "$on_main"
tag_check fail v1.2.3 "$on_main"
tag_check fail player-1.2.3 "$on_main"
tag_check fail player-v01.2.3 "$on_main"
tag_check fail player-v1.02.3 "$on_main"
tag_check fail player-v1.2.3-01 "$on_main"
tag_check fail player-v1.2.3- "$on_main"
tag_check fail player-v1.2.3-rc..1 "$on_main"
tag_check fail player-v1.2.3+ "$on_main"
tag_check fail "player-v1.2.3 " "$on_main"
tag_check fail 'player-v1.2.3;id' "$on_main"
tag_check fail player-vX.Y.Z "$on_main"
tag_check fail "" "$on_main"
# SemVer, but the commit is not on main, or is unknown.
tag_check fail player-v1.2.3 "$off_main"
tag_check fail player-v1.2.3 0000000000000000000000000000000000000000

# --- the server's address (#1335): player/app/packaging/release-address.ts ------------------------
address_check() { # address_check <pass|fail> <publish> <value|-unset-> [want-output]
  local want="$1" publish="$2" value="$3" rc=0
  local -a given=("PUBLISH=$publish")
  if [ "$value" != -unset- ]; then given+=("PLAYER_BACKEND_ORIGIN=$value"); fi
  env -u PUBLISH -u PLAYER_BACKEND_ORIGIN "${given[@]}" node "$root/player/app/packaging/release-address.ts" \
    >"$tmp/address" 2>"$tmp/address-said" || rc=$?
  if [ "$want" = pass ]; then
    if [ "$rc" -ne 0 ] || ! printf 'backend_origin=%s\n' "$4" | cmp -s - "$tmp/address"; then
      bad "address '$value' (publish: $publish): ended with $rc and wrote $(cat "$tmp/address")"
      return
    fi
  elif [ "$rc" -eq 0 ] || [ -s "$tmp/address" ] || ! grep -q '^no release: ' "$tmp/address-said"; then
    bad "address '$value' (publish: $publish): a release went on, or did not say why not"
    return
  fi
  ok "address '$value' (publish: $publish) $want"
}
address_check pass true https://player.example.com https://player.example.com
address_check pass true https://player.example.com:8443 https://player.example.com:8443
address_check pass true ' https://player.example.com/ ' https://player.example.com
# Missing: a repository variable that is not there arrives empty.
address_check fail true ''
address_check fail true ' '
address_check fail true -unset-
for value in player.example.com http://player.example.com http://127.0.0.1:8000 https://player.example.com/api \
  'https://player.example.com?x' 'https://player.example.com#x' https://u:hidden@player.example.com \
  HTTPS://Player.Example.com $'https://player.example.com\npublish=true' $'https://player.example\n.com' 'https://<server>' none; do
  address_check fail true "$value"
done
# Any other build carries none, whatever the variable holds, and says what a release would do.
address_check pass false https://player.example.com ''
if grep -q 'a release would carry https://player.example.com$' "$tmp/address-said"; then ok "address: a dry run names it"; else bad "address: a dry run does not name it"; fi
for value in '' http://player.example.com; do
  address_check pass false "$value" ''
  if grep -q 'a release would stop here' "$tmp/address-said"; then ok "address: a dry run says that a release would stop"; else bad "address: a dry run is silent"; fi
done
# Whether it is a release was lost on the way.
address_check fail '' https://player.example.com
address_check fail yes https://player.example.com
# A value that is refused is not repeated: it could hold a password by mistake.
address_check fail true https://u:hidden@player.example.com
if grep -q hidden "$tmp/address-said"; then bad "address: a refused value is in the log"; else ok "address: a refused value is not in the log"; fi

# --- release-player-assets.sh --------------------------------------------------------------------
assets() { # assets <dir> -> rc
  bash "$here/release-player-assets.sh" "$1" 1.2.3 >/dev/null 2>&1
}
make_set() { # make_set <dir> <targets...>
  local d="$1" t
  shift
  mkdir -p "$d"
  for t in "$@"; do printf 'archive %s\n' "$t" >"$d/classbeat-player-$t-unsigned.tar.gz"; done
}
all_targets=(linux-x64 macos-arm64 macos-x64 windows-x64)

make_set "$tmp/a1" "${all_targets[@]}"
if assets "$tmp/a1" &&
  [ "$(wc -l <"$tmp/a1/SHA256SUMS")" -eq 4 ] &&
  (cd "$tmp/a1" && sha256sum -c --quiet SHA256SUMS) &&
  grep -q 'unsigned and unnotarized' "$tmp/a1/RELEASE_NOTES.md" &&
  grep -q '1.2.3' "$tmp/a1/RELEASE_NOTES.md"; then
  ok "assets: SHA256SUMS for four archives and unsigned release notes"
else
  bad "assets: complete set"
fi

# The notes promise no APK (#853): android-sign may still fail after they are written, so the app is
# mentioned only in the conditional last paragraph. A keyword filter misses a promise worded another
# way ("phone app", "mobile build"), so the whole file is the allowlist: every line is exactly this
# text, and any change to the notes is a change to this test (#862).
notes_want="$(cat <<'WANT'
## classbeat player 1.2.3

**These builds are unsigned and unnotarized.** Code signing and macOS notarisation are not set up
yet, so macOS Gatekeeper and Windows SmartScreen warn when the app is opened.

| System | File |
|---|---|
| Linux x64 | `classbeat-player-linux-x64-unsigned.tar.gz` |
| macOS, Apple silicon | `classbeat-player-macos-arm64-unsigned.tar.gz` |
| macOS, Intel | `classbeat-player-macos-x64-unsigned.tar.gz` |
| Windows x64 | `classbeat-player-windows-x64-unsigned.tar.gz` |

Check a download against `SHA256SUMS`: `sha256sum -c SHA256SUMS --ignore-missing`.

The signed Android app is attached separately, only after it has been signed and verified. If this
release lists `classbeat-player-android.apk`, check it against `SHA256SUMS-android`; if it does
not, this release has no Android app.
WANT
)"
if printf '%s\n' "$notes_want" | cmp -s - "$tmp/a1/RELEASE_NOTES.md"; then
  ok "assets: the release notes are exactly the allowed text, the app mentioned only conditionally"
else
  bad "assets: the release notes differ from the allowed text: $(printf '%s\n' "$notes_want" | diff - "$tmp/a1/RELEASE_NOTES.md" | head -5)"
fi

make_set "$tmp/a2" linux-x64 macos-arm64 windows-x64
if assets "$tmp/a2"; then bad "assets: a missing target was accepted"; else ok "assets: missing target refused"; fi

make_set "$tmp/a3" "${all_targets[@]}"
echo x >"$tmp/a3/extra.txt"
if assets "$tmp/a3"; then bad "assets: an unexpected file was accepted"; else ok "assets: unexpected file refused"; fi

make_set "$tmp/a4" "${all_targets[@]}"
: >"$tmp/a4/classbeat-player-macos-x64-unsigned.tar.gz"
if assets "$tmp/a4"; then bad "assets: an empty archive was accepted"; else ok "assets: empty archive refused"; fi

# --- the workflow --------------------------------------------------------------------------------
wf_check() { # wf_check <description> <command...>: the command must succeed
  local what="$1"
  shift
  if "$@"; then ok "workflow: $what"; else bad "workflow: $what"; fi
}
uses_pinned() { ! grep -E '^\s*-?\s*uses:' "$wf" | grep -Evq 'uses: [A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[0-9a-f]{40} # v[0-9]'; }
# A job key: two-space indent under jobs:, then name and a colon, then only blanks or a comment
# (#1059; a trailing comment used to hide the key, so its grants were filed under the job before).
job_re='^  [A-Za-z0-9_-]+:[[:space:]]*(#.*)?$'
# The Android signing secrets (#849) are the only secrets, and only in android-sign
# (scripts/test-sign-android-apk.sh checks that job); no other job references one.
no_secrets() {
  awk -v re="$job_re" '$0 ~ re { k = $0; sub(/^  /, "", k); sub(/:.*/, "", k); s = (k == "android-sign"); next } !s' "$wf" >"$tmp/not-sign"
  ! grep -q 'secrets\.' "$tmp/not-sign"
}
top_read_only() { awk '/^permissions:/{getline; print; exit}' "$wf" | grep -qx '  contents: read'; }
# contents: write is in publish, publish-android and site-releases only (#849, #1059), once each.
one_write() {
  local j
  [ "$(grep -c 'contents: write' "$wf")" -eq 3 ] || return 1
  for j in publish publish-android site-releases; do
    job_block "$j" && grep -q 'contents: write' "$tmp/job-$j" || return 1
  done
}
# pull-requests: write is in site-releases alone (#1039, #1059), once, and nothing else gains a write scope.
pr_write_in_site_only() {
  [ "$(grep -c 'pull-requests: write' "$wf")" -eq 1 ] || return 1
  job_block site-releases && grep -q 'pull-requests: write' "$tmp/job-site-releases"
}
# Every permission the workflow grants, as "<job>\t<scope>\t<value>" (top level is "(top)"); a
# scalar such as `permissions: write-all` or a flow map is one line with scope "*" (#1052).
permission_grants() { # permission_grants [file]
  awk -v re="$job_re" '
    /^jobs:[[:space:]]*(#.*)?$/ { injobs = 1 }
    injobs && $0 ~ re { job = $0; sub(/^  /, "", job); sub(/:.*/, "", job) }
    inperm && match($0, /^ */) && RLENGTH <= pind && $0 !~ /^ *$/ { inperm = 0 }
    inperm && /^ *(#|$)/ { next }
    inperm {
      line = $0; sub(/^ +/, "", line); key = line; sub(/:.*/, "", key)
      val = line; sub(/^[^:]*: */, "", val); print (job == "" ? "(top)" : job) "\t" key "\t" val
      next
    }
    /^ *permissions:/ {
      match($0, /^ */); pind = RLENGTH; rest = $0; sub(/^ *permissions: */, "", rest)
      if (rest == "") inperm = 1; else print (job == "" ? "(top)" : job) "\t*\t" rest
    }
  ' "${1:-$wf}"
}
# The permissions are exactly this allowlist, per job: contents: read at the top, the two write
# scopes in publish and site-releases, contents: write in publish-android, and no permissions key in any other job.
# Any other scope (actions, id-token, packages ...), write-all, read-all or a second block fails, so
# no job gains a permission without a change to this list (#1052).
permissions_allowlisted() {
  local want
  want="$(printf '%s\t%s\t%s\n' '(top)' contents read publish contents write \
    site-releases contents write site-releases pull-requests write publish-android contents write)"
  [ "$(permission_grants | sort)" = "$(sort <<<"$want")" ] &&
    [ "$(grep -cE '^ *permissions:' "$wf")" -eq 4 ] &&
    ! grep -Eq 'write-all|read-all' "$wf"
}
# A job key with a trailing comment is still a job (#1059): its grants belong to it, not to the job
# before. Fails closed: the fixture's grants must be exactly these.
permissions_comment_tolerant() {
  cat >"$tmp/comment.yml" <<'YML'
permissions:
  contents: read
jobs:
  first: # a trailing comment
    permissions:
      contents: write
  second:
    runs-on: x
  third: # another
    permissions:
      pull-requests: write
YML
  [ "$(permission_grants "$tmp/comment.yml" | sort)" = "$(printf '%s\n' \
    $'(top)\tcontents\tread' $'first\tcontents\twrite' $'third\tpull-requests\twrite' | sort)" ]
}
# The site-data step judges "no change" against main's copy (the branch is cut from main), and the
# bot's pull request body carries the issue link and the footer (#1039). main's sha is read once,
# before the file, and both the file read and the branch base use it: one snapshot (#1052).
site_pr_step() {
  local at_sha at_file
  job_block site-releases || return 1
  [ "$(grep -c 'main_sha=' "$tmp/job-site-releases")" -eq 1 ] || return 1
  at_sha="$(grep -n '^ *main_sha="\$(gh api "repos/\$GH_REPO/git/ref/heads/main" --jq .object.sha)"$' "$tmp/job-site-releases" | cut -d: -f1)"
  at_file="$(grep -n 'contents/\$file?ref=\$main_sha" >"\$RUNNER_TEMP/main-file.json"$' "$tmp/job-site-releases" | cut -d: -f1)"
  [ -n "$at_sha" ] && [ -n "$at_file" ] && [ "$at_sha" -lt "$at_file" ] || return 1
  [ "$(grep -c 'contents/\$file?ref=' "$tmp/job-site-releases")" -eq 1 ] &&
    [ "$(grep -c 'git/refs"' "$tmp/job-site-releases")" -eq 1 ] &&
    grep -q 'git/refs" -f ref="refs/heads/\$branch" -f sha="\$main_sha"' "$tmp/job-site-releases" &&
    grep -q 'cmp -s "\$RUNNER_TEMP/site-releases.json" "\$RUNNER_TEMP/main-releases.json"' "$tmp/job-site-releases" &&
    ! grep -q 'cmp -s [^ ]* "\$file"' "$tmp/job-site-releases" &&
    grep -q 'Refs #793' "$tmp/job-site-releases" &&
    grep -q 'Generated with \[Claude Code\](https://claude.com/claude-code)' "$tmp/job-site-releases" &&
    grep -q -- '-f body="\$body"' "$tmp/job-site-releases"
}
# The site step is in its own job after publish, guarded like publish, and not in publish; no job
# needs it, so a failure there cannot stop the assets or the APK from being attached (#1059).
site_job_separate() {
  job_block site-releases && job_block publish || return 1
  grep -Eq '^    needs: \[verify, publish\]$' "$tmp/job-site-releases" &&
    grep -q "needs.verify.outputs.publish == 'true' && github.event_name != 'pull_request' && startsWith(github.ref, 'refs/tags/player-v')" "$tmp/job-site-releases" &&
    ! grep -q 'site-releases-json' "$tmp/job-publish" &&
    ! grep -Eq 'needs:.*site-releases' "$wf"
}
# Each job (two-space key under jobs:) has its own timeout-minutes (#756).
all_timeouts() {
  local jobs timeouts
  jobs="$(awk -v re="$job_re" '/^jobs:/{j=1; next} j && $0 ~ re' "$wf" | wc -l)"
  timeouts="$(grep -cE '^    timeout-minutes: [0-9]+$' "$wf")"
  [ "$jobs" -ge 4 ] && [ "$jobs" -eq "$timeouts" ]
}
# The only job with write access publishes, and only on a tag push or a non-dry-run dispatch on a tag.
publish_guarded() {
  job_block publish || return 1
  cp "$tmp/job-publish" "$tmp/publish"
  grep -q "github.event_name != 'pull_request'" "$tmp/publish" &&
    grep -q "needs.verify.outputs.publish == 'true'" "$tmp/publish" &&
    grep -q "startsWith(github.ref, 'refs/tags/player-v')" "$tmp/publish" &&
    grep -q 'contents: write' "$tmp/publish" &&
    grep -q -- '--verify-tag' "$tmp/publish"
}
# The block of one job (two-space key under jobs:) into $tmp/job-<name>.
job_block() {
  awk -v j="$1" -v re="$job_re" '
    $0 ~ re { if (p) exit; k = $0; sub(/^  /, "", k); sub(/:.*/, "", k); if (k == j) p = 1; next }
    p' "$wf" >"$tmp/job-$1"
  [ -s "$tmp/job-$1" ]
}
# No build starts before verify has checked the tag (#783).
build_needs_verify() {
  job_block build && grep -Eq '^    needs: (verify|\[([a-z_-]+, )*verify(, [a-z_-]+)*\])$' "$tmp/job-build"
}
# publish's if: is one line of conditions all joined with &&: no ||, no negated group, and each
# required condition is one of its terms (#783).
publish_if_and_only() {
  local cond term need found
  job_block publish || return 1
  [ "$(grep -c '^    if: ' "$tmp/job-publish")" -eq 1 ] || return 1
  cond="$(sed -n 's/^    if: //p' "$tmp/job-publish")"
  case "$cond" in *'||'* | *'!('*) return 1 ;; esac
  for need in "needs.verify.outputs.publish == 'true'" "github.event_name != 'pull_request'" \
    "startsWith(github.ref, 'refs/tags/player-v')"; do
    found=0
    while IFS= read -r term; do
      term="$(sed -E 's/^ +| +$//g' <<<"$term")"
      if [ "$term" = "$need" ]; then found=1; fi
    done <<<"${cond//&&/$'\n'}"
    [ "$found" -eq 1 ] || return 1
  done
}
# No trigger that runs with write access on a pull request's code (#783).
no_pr_target() { ! grep -q 'pull_request_target' "$wf"; }
# publish runs <pattern> in a step before gh release create.
before_release() {
  local at rel
  job_block publish || return 1
  at="$(grep -nE -- "$1" "$tmp/job-publish" | head -n1 | cut -d: -f1)"
  rel="$(grep -n 'gh release create' "$tmp/job-publish" | head -n1 | cut -d: -f1)"
  [ -n "$at" ] && [ -n "$rel" ] && [ "$at" -lt "$rel" ]
}
# publish checks the downloaded archives against SHA256SUMS before uploading them (#783).
publish_checks_sums() { before_release '^ +sha256sum -c --strict SHA256SUMS$'; }
# publish checks that the remote tag still points at the built commit, and fails if not (#783).
publish_checks_tag() {
  before_release 'git ls-remote "\$REPO_URL" "refs/tags/\$TAG"' &&
    grep -q '^          COMMIT: \${{ github.sha }}$' "$tmp/job-publish" &&
    grep -A3 'if \[ "\$remote" != "\$COMMIT" \]; then' "$tmp/job-publish" | grep -q '^ *exit 1$'
}
# Each build starts the package it made and checks it, between packaging and upload (#1300).
build_checks_package() {
  local at
  job_block build || return 1
  at="$(grep -nE '^ +run: .*(package-desktop\.sh|packaging/check-package\.ts "\$ARCHIVE"$)|upload-artifact@' "$tmp/job-build" | grep -oE 'package-desktop|check-package|upload-artifact' | tr '\n' ' ')"
  [ "$at" = "package-desktop check-package upload-artifact " ] && ! grep -q 'continue-on-error' "$tmp/job-build"
}
# The version is checked once, in verify, and every build is given that one by its job's env: (#1309).
# A build that lost it would be a development build, so each line must be there as it is, and no step sets its own.
builds_have_version() {
  local j
  local line='      PLAYER_VERSION: ${{ needs.verify.outputs.version }}'
  local code='      PLAYER_VERSION_CODE: ${{ needs.verify.outputs.version_code }}'
  for j in build android-build; do
    job_block "$j" && sed '/^    steps:/,$d' "$tmp/job-$j" | grep -A2 -x '    env:' | grep -qxF "$line" || return 1
  done
  grep -qxF "$code" "$tmp/job-android-build" &&
    grep -q 'bash scripts/check-apk-version.sh "$apk"$' "$tmp/job-android-build" &&
    [ "$(grep -c 'PLAYER_VERSION\b' "$wf")" -eq 2 ] && [ "$(grep -c 'PLAYER_VERSION_CODE' "$wf")" -eq 1 ] &&
    grep -qxF '      version: ${{ steps.mode.outputs.version }}' "$wf" &&
    grep -qxF '      version_code: ${{ steps.mode.outputs.version_code }}' "$wf"
}
# A dry run has a version too, so it shows all of it. Its numbers and its code are not those of a
# development build, or a build that lost one of them would pass.
dry_run_version() {
  [ "$(grep -c 'echo "version=0.0.1-dry-run.g${COMMIT:0:12}" >>"$GITHUB_OUTPUT"$' "$wf")" -eq 1 ] &&
    [ "$(grep -c 'echo "version_code=3" >>"$GITHUB_OUTPUT"$' "$wf")" -eq 1 ]
}
# The server's address (#1335): the repository variable is read once, by the step that checks it after the
# decision to publish, and every desktop build is given what that step wrote, before it packages.
address_from_verify() {
  job_block verify && job_block build || return 1
  [ "$(grep -c 'vars\.' "$wf")" -eq 1 ] && [ "$(grep -c 'PLAYER_BACKEND_ORIGIN:' "$wf")" -eq 1 ] &&
    ! grep -Eq 'continue-on-error|^ *(shell|if):' "$tmp/job-verify" &&
    [ "$(grep -A5 '^      - id: address$' "$tmp/job-verify")" = "$(cat <<'WANT'
      - id: address
        name: Check the server's address (a release only)
        env:
          PUBLISH: ${{ steps.mode.outputs.publish }}
          PLAYER_BACKEND_ORIGIN: ${{ vars.PLAYER_BACKEND_ORIGIN }}
        run: node player/app/packaging/release-address.ts >>"$GITHUB_OUTPUT"
WANT
)" ] &&
    [ "$(grep -nE 'id: (mode|address)$' "$tmp/job-verify" | sed 's/.*id: //' | tr '\n' ' ')" = "mode address " ] &&
    grep -qxF '      backend_origin: ${{ steps.address.outputs.backend_origin }}' "$tmp/job-verify" &&
    [ "$(grep -c 'backend_origin' "$wf")" -eq 2 ] &&
    [ "$(grep -A3 "name: Give the package the server's address" "$tmp/job-build")" = "$(cat <<'WANT'
      - name: Give the package the server's address (a release only)
        env:
          PUBLISH: ${{ needs.verify.outputs.publish }}
          ADDRESS: ${{ needs.verify.outputs.backend_origin }}
WANT
)" ] &&
    [ "$(grep -oE "Give the package the server's address|package-desktop\.sh|check-package\.ts" "$tmp/job-build" | tail -n3 | tr '\n' '|')" = \
      "Give the package the server's address|package-desktop.sh|check-package.ts|" ]
}
# That step of the build, run as it is written: a release's address goes to the later steps, also an empty one,
# which the packaging refuses (packaging/address.ts); no other build gets the setting at all.
address_given() { # address_given <publish> <address> <want-rc> <want-text>
  local rc=0
  : >"$tmp/github-env"
  PUBLISH="$1" ADDRESS="$2" GITHUB_ENV="$tmp/github-env" bash -e "$tmp/give-address" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$3" ] && [ "$(cat "$tmp/github-env")" = "$4" ]
}
address_step_runs() {
  job_block build || return 1
  awk '/name: Give the package the server/ { s = 1; next } s && /^      (- |#)/ { exit } s && r { print } s && /^        run: \|$/ { r = 1 }' \
    "$tmp/job-build" >"$tmp/give-address"
  [ -s "$tmp/give-address" ] &&
    address_given true https://player.example.com 0 PLAYER_BACKEND_ORIGIN=https://player.example.com &&
    address_given true '' 0 PLAYER_BACKEND_ORIGIN= &&
    address_given false https://player.example.com 0 '' &&
    address_given '' https://player.example.com 1 ''
}
# Nothing creates, moves or deletes a tag or a release, or pushes; no shell tracing that could echo values.
no_tag_changes() { ! grep -Eq 'git (push|tag)|--delete|release (delete|edit)|--clobber|set -x|--force' "$wf"; }
# Values a pusher controls, and the repository's variables, reach scripts only through env:, never pasted into a run: script.
no_injection() {
  ! grep -E 'github\.(ref_name|ref|head_ref|event\.)|inputs\.|vars\.' "$wf" |
    grep -Evq '^\s+[A-Z_]+: \$\{\{[^}]*\}\}$|^\s+if: |^\s+group: |^\s+cancel-in-progress: '
}

wf_check "exists" test -f "$wf"
wf_check "every action is pinned to a full commit SHA" uses_pinned
wf_check "references no secret outside android-sign" no_secrets
wf_check "top-level permissions are contents: read" top_read_only
wf_check "contents: write only in publish, publish-android and site-releases" one_write
wf_check "pull-requests: write only in site-releases" pr_write_in_site_only
wf_check "every job's permissions match the allowlist: no other scope, no write-all" permissions_allowlisted
wf_check "a job key with a trailing comment keeps its own grants" permissions_comment_tolerant
wf_check "site job exists, needs publish, and nothing waits for it" site_job_separate
wf_check "site pull request reads main's sha once for the file and the branch, with link and footer" site_pr_step
wf_check "every job has a timeout" all_timeouts
wf_check "publish is guarded and uses --verify-tag" publish_guarded
wf_check "never moves or deletes a tag, never traces" no_tag_changes
wf_check "build needs verify" build_needs_verify
wf_check "publish's if: joins its conditions with &&" publish_if_and_only
wf_check "no pull_request_target trigger" no_pr_target
wf_check "publish checks SHA256SUMS before uploading" publish_checks_sums
wf_check "publish checks the remote tag still points at github.sha" publish_checks_tag
wf_check "every desktop package is started and checked before it is kept" build_checks_package
wf_check "every build is given the version that verify checked" builds_have_version
wf_check "a dry run has a version" dry_run_version
wf_check "every desktop build is given the server's address that verify checked" address_from_verify
wf_check "a release's build has the address, or an empty one, and no other build has any" address_step_runs
wf_check "untrusted values pass through env only" no_injection

exit "$fail"
