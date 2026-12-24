#!/usr/bin/env bash
# Tests check-apk-address.sh on fake dexdump text (#1339). No network, no SDK.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fail=0
unset PLAYER_BACKEND_ORIGIN
A=https://player.example.com
field() { # field <name> <value>
  printf "    #1              : (in Lorg/classbeat/player/BuildConfig;)\n      name          : '%s'\n      type          : 'Ljava/lang/String;'\n      access        : 0x0019 (PUBLIC STATIC FINAL)\n      value         : \"%s\"\n" "$1" "$2"
}
class() { printf "Class #0            -\n  Class descriptor  : 'L%s;'\n  Static fields     -\n" "$1"; }
apk() { # apk <address>: the class as Gradle writes it, between others
  class org/classbeat/player/Other
  field BACKEND_ORIGIN https://other.example.com
  class org/classbeat/player/BuildConfig
  field APPLICATION_ID org.classbeat.player
  field BACKEND_ORIGIN "$1"
  field BUILD_TYPE release
  class org/classbeat/player/Shell
  field NAME x
}
expect() { # expect <ok|fail> <name> <dump text> [VAR=value...]
  local want="$1" name="$2" text="$3" rc=0
  shift 3
  printf '%s\n' "$text" | env "$@" bash "$here/check-apk-address.sh" >/dev/null 2>&1 || rc=$?
  if { [ "$want" = ok ] && [ "$rc" -eq 0 ]; } || { [ "$want" = fail ] && [ "$rc" -eq 1 ]; }; then
    echo "ok   $name"
  else
    echo "FAIL $name (exit $rc)" >&2
    fail=1
  fi
}

expect ok "a release carries its address" "$(apk "$A")" "PLAYER_BACKEND_ORIGIN=$A"
expect ok "any other build carries none" "$(apk "")"
expect fail "a release's APK without the address" "$(apk "")" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "an address where none is asked for" "$(apk "$A")"
expect fail "another address" "$(apk https://other.example.com)" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "the address and something after it" "$(apk "$A:8443")" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "a dot is a dot" "$(apk https://player-example.com)" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "a star asked for matches nothing else" "$(apk "$A")" "PLAYER_BACKEND_ORIGIN=*"
expect fail "an address that was lost on the way" "$(apk "")" PLAYER_BACKEND_ORIGIN=
expect fail "the constant twice" "$(apk "$A"; apk "$A")" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "the constant in another class only" "$(class org/classbeat/player/Other; field BACKEND_ORIGIN "$A")" "PLAYER_BACKEND_ORIGIN=$A"
expect fail "no constant, with none asked for" "$(class org/classbeat/player/BuildConfig; field NAME "")"
expect fail "nothing to read" ""

exit "$fail"
