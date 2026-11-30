#!/usr/bin/env bash
# Tests check-ios-shots-fresh.sh and the export's clean-out (#1004) with touch -d timestamps: no Xcode, no network.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
expect() { # expect <ok|fail> <name> <command...>
  local want="$1" name="$2" rc=0
  shift 2
  "$@" >/dev/null 2>&1 || rc=$?
  if { [ "$want" = ok ] && [ "$rc" -eq 0 ]; } || { [ "$want" = fail ] && [ "$rc" -ne 0 ]; }; then
    echo "ok   $name"
  else
    echo "FAIL $name (exit $rc)" >&2
    fail=1
  fi
}
chk="$here/check-ios-shots-fresh.sh"
touch -d '2026-11-30 10:00:00' "$tmp/marker"
mkdir "$tmp/fresh" "$tmp/stale" "$tmp/empty"
touch -d '2026-11-30 10:05:00' "$tmp/fresh/ios-a.png"
touch -d '2026-11-30 10:05:00' "$tmp/stale/ios-a.png"
touch -d '2026-11-26 10:05:00' "$tmp/stale/ios-b.png"
expect ok "fresh shots pass" bash "$chk" "$tmp/fresh" "$tmp/marker"
expect ok "an empty dir passes" bash "$chk" "$tmp/empty" "$tmp/marker"
expect ok "a missing dir passes" bash "$chk" "$tmp/none" "$tmp/marker"
expect fail "one shot older than the run fails" bash "$chk" "$tmp/stale" "$tmp/marker"
expect fail "a missing marker fails" bash "$chk" "$tmp/fresh" "$tmp/nomarker"
# The export removes PNGs left in its output dir, so a stale one cannot survive next to the new shots.
mkdir -p "$tmp/bin" "$tmp/bundle.xcresult" "$tmp/out"
cat >"$tmp/bin/xcrun" <<'FAKE'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do [ "$1" = --output-path ] && out="$2"; shift; done
printf png >"$out/A.png"
echo '[{"attachments":[{"exportedFileName":"A.png","suggestedHumanReadableName":"ios-new_0_U.png"}]}]' >"$out/manifest.json"
FAKE
chmod +x "$tmp/bin/xcrun"
touch -d '2026-11-26 10:00:00' "$tmp/out/ios-old_0_U.png"
PATH="$tmp/bin:$PATH" bash "$here/export-xcresult-screenshots.sh" "$tmp/bundle.xcresult" "$tmp/out" >/dev/null 2>&1
expect ok "the export keeps the new shot" test -f "$tmp/out/ios-new_0_U.png"
expect fail "the export removes a stale shot already in the output dir" test -f "$tmp/out/ios-old_0_U.png"
# A marker older than the export means the export's own output passes the check.
touch -d '2026-01-01 00:00:00' "$tmp/oldmarker"
expect ok "export output passes the check" bash "$chk" "$tmp/out" "$tmp/oldmarker"
exit "$fail"
