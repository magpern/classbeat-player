#!/usr/bin/env bash
# Tests check-apk-version.sh on fake `aapt2 dump badging` text (#1309). No network, no SDK.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fail=0
unset PLAYER_VERSION PLAYER_VERSION_CODE
badging() { # badging <code> <name>
  printf "package: name='org.classbeat.player' versionCode='%s' versionName='%s' platformBuildVersionName='16' compileSdkVersion='36'\nminSdkVersion:'28'\n" "$1" "$2"
}
expect() { # expect <ok|fail> <name> <dump text> [VAR=value...]
  local want="$1" name="$2" text="$3" rc=0
  shift 3
  printf '%s\n' "$text" | env "$@" bash "$here/check-apk-version.sh" >/dev/null 2>&1 || rc=$?
  if { [ "$want" = ok ] && [ "$rc" -eq 0 ]; } || { [ "$want" = fail ] && [ "$rc" -eq 1 ]; }; then
    echo "ok   $name"
  else
    echo "FAIL $name (exit $rc)" >&2
    fail=1
  fi
}

expect ok "a development build" "$(badging 1 development)"
expect ok "a release" "$(badging 2004006 1.2.3)" PLAYER_VERSION=1.2.3 PLAYER_VERSION_CODE=2004006
expect ok "a pre-release" "$(badging 2004005 1.2.3-rc.1)" PLAYER_VERSION=1.2.3-rc.1 PLAYER_VERSION_CODE=2004005
expect fail "a release's APK with no version asked for" "$(badging 2004006 1.2.3)"
expect fail "a development build where a release is asked for" "$(badging 1 development)" PLAYER_VERSION=1.2.3 PLAYER_VERSION_CODE=2004006
expect fail "the release where its pre-release is asked for" "$(badging 2004005 1.2.3)" PLAYER_VERSION=1.2.3-rc.1 PLAYER_VERSION_CODE=2004005
expect fail "the pre-release where its release is asked for" "$(badging 2004006 1.2.3-rc.1)" PLAYER_VERSION=1.2.3 PLAYER_VERSION_CODE=2004006
expect fail "another code" "$(badging 1 1.2.3)" PLAYER_VERSION=1.2.3 PLAYER_VERSION_CODE=2004006
expect fail "a dot is a dot" "$(badging 2004006 1x2.3)" PLAYER_VERSION=1.2.3 PLAYER_VERSION_CODE=2004006
expect fail "a star asked for matches nothing else" "$(badging 2004006 1.2.3)" "PLAYER_VERSION=*" PLAYER_VERSION_CODE=2004006
expect fail "an empty version" "$(badging 1 development)" PLAYER_VERSION= PLAYER_VERSION_CODE=1
expect fail "no package line" "minSdkVersion:'28'"

exit "$fail"
