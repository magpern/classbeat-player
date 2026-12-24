#!/usr/bin/env bash
# Tests how a release gets the server's address (issues #1335 and #1339): player/app/packaging/release-address.ts,
# its rule beside the phone apps' own, and .github/workflows/release-player.yml: the variable is read once, in
# verify; the desktop and the Android builds are given what verify wrote; no other build has any; the APK is
# checked as built and as signed. Changes to a copy of the workflow must each be noticed.
# Run by scripts/test-release-player.sh. Touches no network.
# The workflow checks are functions that are called by name, and the patterns quote workflow text literally.
# shellcheck disable=SC2329,SC2016
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
wf="$root/.github/workflows/release-player.yml"
fail=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

ok() { echo "ok: $*"; }
bad() { echo "FAIL: $*"; fail=1; }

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

# --- one rule for the desktop and the phone apps (#1339) ------------------------------------------
# The desktop's rule alone takes these hosts; the Android build and both phone apps refuse them.
for value in 'https://*.example.com' https://my_host.example.com 'https://[::1]' https://player..example.com \
  https://player.example.com. "https://a'b.example.com" 'https://$HOME.example.com' https://player.example.com:0; do
  address_check fail true "$value"
done
# The phone apps' rule alone takes these.
for value in https://player.example.com:443 https://player.example.com:65536 https://1.2.3.999; do
  address_check fail true "$value"
done
address_check pass true https://xn--mller-kva.example.com https://xn--mller-kva.example.com
address_check pass true https://192.0.2.7:8443 https://192.0.2.7:8443
# The same expression in all three places; a script string doubles the backslash, a slash there needs one.
same_rule() {
  local ours android ios
  ours="$(sed -n 's/^const PHONE_ORIGIN = \/\(.*\)\/;$/\1/p' "$root/player/app/packaging/address.ts" | sed 's/\\\//\//g')"
  android="$(sed -n 's/^    val https = Regex("\(.*\)")$/\1/p' "$root/player/mobile/android/app/build.gradle.kts" | sed 's/\\\\/\\/g')"
  ios="$(sed -n 's/^const SETTING = .*backendOrigin = "(\(.*\))?".*$/^\1$/p' "$root/player/mobile/test/ios-transport-rules.ts" | sed 's/\\\//\//g')"
  [ -n "$ours" ] && [ "$ours" = "$android" ] && [ "$ours" = "$ios" ]
}
if same_rule; then ok "address: the release, the Android build and the iPhone app's guard have one rule"; else bad "address: the rules of the release and of the phone apps differ"; fi

# --- the workflow --------------------------------------------------------------------------------
job_block() { # job_block <job>: its lines into $tmp/job-<job>
  awk -v j="$1" '
    /^  [A-Za-z0-9_-]+:[[:space:]]*(#.*)?$/ { if (p) exit; k = $0; sub(/^  /, "", k); sub(/:.*/, "", k); if (k == j) p = 1; next }
    p' "$wf" >"$tmp/job-$1"
  [ -s "$tmp/job-$1" ]
}
step_block() { # step_block <job> <name>: every line of the steps of that name up to the next step, but for comments
  awk -v n="      - name: $2" '/^ *#/ { next } /^      - / { p = ($0 == n) } p' "$tmp/job-$1"
}
give="Give the package the server's address (a release only)"
# The repository variable is read once, by the step that checks it after the decision to publish. Each place that
# names the setting is counted, so none of them can be added, and none can stand in for another.
address_from_verify() {
  job_block verify || return 1
  [ "$(grep -c 'vars\.' "$wf")" -eq 1 ] && [ "$(grep -c 'PLAYER_BACKEND_ORIGIN' "$wf")" -eq 4 ] &&
    [ "$(grep -c 'PLAYER_BACKEND_ORIGIN:' "$wf")" -eq 2 ] && ! grep -qi 'classbeat\.backendOrigin' "$wf" &&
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
    [ "$(grep -c 'backend_origin' "$wf")" -eq 4 ]
}
# The step that hands the address on, the whole of it: with a condition it could be left out, and with
# continue-on-error it could fail, and the release would go on without an address.
gives_address() { # gives_address <job>
  job_block "$1" && [ "$(step_block "$1" "$give")" = "$(cat <<'WANT'
      - name: Give the package the server's address (a release only)
        env:
          PUBLISH: ${{ needs.verify.outputs.publish }}
          ADDRESS: ${{ needs.verify.outputs.backend_origin }}
        run: |
          case "$PUBLISH:$ADDRESS" in
            true:) echo "a release without the server's address is not built" >&2; exit 1 ;;
            true:*) echo "PLAYER_BACKEND_ORIGIN=$ADDRESS" >>"$GITHUB_ENV" ;;
            false:*) echo "no release: the package carries no address" ;;
            *) echo "PUBLISH is neither true nor false" >&2; exit 1 ;;
          esac
WANT
)" ]
}
in_order() { # in_order <job> <a|b|c>: the last place of each comes in this order, and none is missing
  [ "$(grep -v '^ *#' "$tmp/job-$1" | grep -oE "$2" | tail -n "$(tr '|' '\n' <<<"$2" | wc -l)" | tr '\n' '|')" = "${2//\\/}|" ]
}
# The package is made and checked in every case too: the check compares its address with the one handed on.
desktop_given() {
  gives_address build && ! grep -Eq "^ *[\"']?(continue-on-error|if)[\"']?:" \
    <<<"$(step_block build 'Package (unsigned)'; step_block build 'Start the package and check it')" && in_order build "Give the package the server's address|package-desktop\.sh|check-package\.ts"
}
# No step of the Android build has a condition, so none of them, the check of the APK included, can be left out.
android_given() {
  gives_address android-build && ! grep -Eq "continue-on-error|^ *(- )?[\"']?(shell|if)[\"']?:" "$tmp/job-android-build" &&
    grep -qxF '          DEXDUMP="$ANDROID_HOME/build-tools/36.0.0/dexdump" bash scripts/check-apk-address.sh "$apk"' "$tmp/job-android-build" &&
    in_order android-build "Give the package the server's address|assembleRelease|check-apk-address\.sh|upload-artifact"
}
# The signed APK is compared with what verify wrote, whatever the build's job did, before it is kept.
signed_apk_checked() {
  job_block android-sign && ! grep -q 'continue-on-error' "$tmp/job-android-sign" &&
    [ "$(step_block android-sign 'Check the signed APK and write SHA256SUMS-android')" = "$(cat <<'WANT'
      - name: Check the signed APK and write SHA256SUMS-android
        env:
          PLAYER_BACKEND_ORIGIN: ${{ needs.verify.outputs.backend_origin }}
        run: |
          set -euo pipefail
          AAPT2="$ANDROID_HOME/build-tools/36.0.0/aapt2" \
            bash scripts/check-apk-manifest.sh release "$RUNNER_TEMP/android/classbeat-player-android.apk"
          DEXDUMP="$ANDROID_HOME/build-tools/36.0.0/dexdump" \
            bash scripts/check-apk-address.sh "$RUNNER_TEMP/android/classbeat-player-android.apk"
          cd "$RUNNER_TEMP/android"
          sha256sum classbeat-player-android.apk >SHA256SUMS-android
          cat SHA256SUMS-android
WANT
)" ] && in_order android-sign 'sign-android-apk\.sh|check-apk-address\.sh|upload-artifact'
}
# That step, run as it is written: a release's address goes to the later steps, a release without one ends
# there, and no other build gets the setting at all.
address_given() { # address_given <publish> <address> <want-rc> <want-text>
  local rc=0
  : >"$tmp/github-env"
  PUBLISH="$1" ADDRESS="$2" GITHUB_ENV="$tmp/github-env" bash -e "$tmp/give-address" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$3" ] && [ "$(cat "$tmp/github-env")" = "$4" ]
}
address_step_runs() { # address_step_runs <job>
  job_block "$1" || return 1
  step_block "$1" "$give" | sed '1,/^        run: |$/d' >"$tmp/give-address"
  [ -s "$tmp/give-address" ] &&
    address_given true https://player.example.com 0 PLAYER_BACKEND_ORIGIN=https://player.example.com &&
    address_given true '' 1 '' &&
    address_given false '' 0 '' &&
    address_given false https://player.example.com 0 '' &&
    address_given '' https://player.example.com 1 '' &&
    address_given yes https://player.example.com 1 ''
}
wf_check() { # wf_check <description> <command...>: the command must succeed
  local what="$1"
  shift
  if "$@"; then ok "workflow: $what"; else bad "workflow: $what"; fi
}
wf_check "the address is read and checked once, in verify" address_from_verify
wf_check "every desktop build is given the server's address that verify checked" desktop_given
wf_check "the Android build is given the same, and its APK is checked" android_given
wf_check "the signed APK is checked against verify's address" signed_apk_checked
for job in build android-build; do
  wf_check "$job: a release has the address or ends, and no other build has any" address_step_runs "$job"
done

# --- changes that must be noticed (#1339) ---------------------------------------------------------
real="$wf"
notices() { # notices <what> <check> <sed script>: the check refuses a copy of the workflow with that change
  local what="$1" check="$2"
  sed -E "$3" "$real" >"$tmp/changed.yml"
  if cmp -s "$real" "$tmp/changed.yml"; then bad "the change '$what' changes nothing"; return; fi
  wf="$tmp/changed.yml"
  if "$check"; then bad "not noticed: $what"; else ok "noticed: $what"; fi
  wf="$real"
}
own_env='/^          ADDRESS: /'
for at in 'desktop_given /^  build:$/,/^  checksums:$/' 'android_given /^  android-build:$/,/^  android-sign:$/'; do
  check="${at%% *}"
  job="${at#* }"
  notices "$check: a condition after the step's env" "$check" "$job{${own_env}a\\        if: github.event_name == 'workflow_dispatch'
}"
  notices "$check: a condition before it" "$check" "$job{/- name: Give the package/a\\        if: needs.verify.outputs.publish == 'true'
}"
  notices "$check: a condition at the step's end" "$check" "$job{/^          esac\$/a\\        \"if\": false
}"
  notices "$check: continue-on-error" "$check" "$job{${own_env}a\\        continue-on-error: true
}"
  notices "$check: a condition after the comment that follows the step" "$check" "$job{/^          esac\$/a\\      # a remark\n        if: false
}"
  notices "$check: a comment before a condition" "$check" "$job{${own_env}a\\        # a remark\n        if: false
}"
  notices "$check: the value pasted into the script" "$check" "$job s/ORIGIN=\\\$ADDRESS/ORIGIN=\\\${{ needs.verify.outputs.backend_origin }}/"
  notices "$check: a release without an address goes on" "$check" "$job{/^            true:\\)/d
}"
  notices "$check: a dry run gets the address too" "$check" "$job s/^            true:\\*\\)/            *:*)/"
  notices "$check: the step under another name" "$check" "$job s/- name: Give the package/- name: Give nothing/"
done
notices "a condition on the check of the desktop package" desktop_given 's/^      - name: Start the package and check it$/&\n        if: false/'
notices "a condition on the check of the signed APK" signed_apk_checked 's/^          cat SHA256SUMS-android$/&\n        if: false/'
notices "a condition on the check of the built APK" android_given "s/^      - name: Check the built APK\$/&\n        if: false/"
notices "the built APK is not checked" android_given '/check-apk-address\.sh "\$apk"$/d'
notices "the signed APK is not checked" signed_apk_checked '/check-apk-address\.sh "\$RUNNER_TEMP/d'
notices "the signed APK is checked against no address" signed_apk_checked '/^  android-sign:$/,/^  publish:$/{/PLAYER_BACKEND_ORIGIN:/d
}'
notices "the address as a Gradle property on the command line" address_from_verify 's/offline assembleRelease$/& "-Pclassbeat.backendOrigin=$ADDRESS"/'
notices "the variable read past the check" address_from_verify 's/^          ADDRESS: .*/          ADDRESS: ${{ vars.PLAYER_BACKEND_ORIGIN }}/'
notices "an address of the build's own" address_from_verify 's/^      PLAYER_VERSION_CODE: .*/&\n      PLAYER_BACKEND_ORIGIN: https:\/\/other.example.com/'

exit "$fail"
