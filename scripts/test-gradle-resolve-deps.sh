#!/usr/bin/env bash
# Tests scripts/gradle-resolve-deps.sh with a fake gradlew (no Gradle, no network): a clean run, a 429
# that is retried, an error that is not a download error (fails at once), and a 429 that never ends.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail=0
export GRADLE_RESOLVE_WAIT_UNIT=0
# $1 = case name, $2 = fake gradlew body (it may use $n, the call number), $3 = expected exit, $4 = expected calls
run_case() {
  rm -f "$tmp/count"
  # shellcheck disable=SC2016 # the fake gradlew's text, expanded when it runs, not here
  printf '#!/usr/bin/env bash\nn=$(( $(cat "%s/count" 2>/dev/null || echo 0) + 1 )); echo $n >"%s/count"\n%s\n' "$tmp" "$tmp" "$2" >"$tmp/gradlew"
  chmod +x "$tmp/gradlew"
  bash "$here/gradle-resolve-deps.sh" "$tmp" >"$tmp/out" 2>&1
  code=$?
  calls=$(cat "$tmp/count" 2>/dev/null || echo 0)
  if [ "$code" = "$3" ] && [ "$calls" = "$4" ]; then echo "ok   $1"; else echo "FAIL $1 (exit $code, calls $calls)"; fail=1; fi
}
run_case "a clean run is one call" 'exit 0' 0 1
# shellcheck disable=SC2016 # $n belongs to the fake gradlew
run_case "a 429 is retried and then succeeds" '[ $n -ge 3 ] && exit 0; echo "Received status code 429 from server: Too Many Requests"; exit 1' 0 3
run_case "a resolution error is not retried" 'echo "Could not resolve all files for configuration :app:x"; exit 1' 1 1
# shellcheck disable=SC2016 # $n belongs to the fake gradlew
run_case "a 504 for the Gradle distribution is retried" '[ $n -ge 2 ] && exit 0; echo "java.io.IOException: Server returned HTTP response code: 504 for URL: https://services.gradle.org/x.zip"; exit 1' 0 2
run_case "a 429 that never ends fails after 5 attempts" 'echo "Received status code 429 from server"; exit 1' 1 5
# A Gradle that hangs is ended after the limit and tried again; the message names the last address (#1194).
# shellcheck disable=SC2016 # $n belongs to the fake gradlew
GRADLE_RESOLVE_LIMIT=1 run_case "a hang is ended and retried" '[ $n -ge 2 ] && exit 0; echo "Downloading https://repo.test/a.jar to /x"; sleep 311' 0 2
if [ "$(pgrep -fc '^sleep 311$')" = 0 ]; then echo "ok   and nothing it started is left"; else echo "FAIL a process is left"; fail=1; fi
GRADLE_RESOLVE_LIMIT=1 run_case "a hang that never ends fails after 5 attempts" 'echo "Downloading https://repo.test/a.jar?sig=SECRET to /x"; echo "Get more help at https://help.gradle.org."; sleep 311' 1 5
says() { if grep -Fq -- "$2" "$tmp/out"; then echo "ok   $1"; else echo "FAIL $1: no [$2] in:"; cat "$tmp/out"; fail=1; fi; }
says "it names the last download" "after 5 attempts (no end after 1s) (last address: https://repo.test/a.jar)"
says "each download is shown" "Downloading https://repo.test/a.jar?<redacted> to /x"
# A library that is not the one gradle/verification-metadata.xml names is never fetched again, even when a download
# error came before it, and the workflow is told not to save it in the cache (#1194).
: >"$tmp/output"
GITHUB_OUTPUT="$tmp/output" run_case "a library with a wrong checksum fails at once" 'echo "Received status code 429 from server"; echo "Dependency verification failed for configuration :app:x"; exit 1' 1 1
says "with a message" "::error::a library does not match gradle/verification-metadata.xml"
if [ "$(cat "$tmp/output")" = refused=true ]; then echo "ok   and the output that keeps it out of the cache"; else echo "FAIL no refused=true"; fail=1; fi
# Gradle is asked for the downloads only, never for a test or a build task: this script runs it again.
# shellcheck disable=SC2016 # "$@" belongs to the fake gradlew
run_case "Gradle runs the one download task" 'echo "args: $*"' 0 1
says "and nothing else" "args: --no-daemon --info -I $here/ci-resolve-deps.init.gradle ciResolveDependencies"
# The init script sweeps every resolvable configuration, with no list of names to fall behind (#1096:
# the Kotlin compiler classpath was missed by a list). These checks fail if a list comes back or the
# sweep stops covering the buildscript classpath.
init="$here/ci-resolve-deps.init.gradle"
# $1 = name, $2 = extended regex, $3 = "present" or "absent"
check_init() {
  grep -Eq "$2" "$init"
  found=$?
  if { [ "$3" = present ] && [ $found -eq 0 ]; } || { [ "$3" = absent ] && [ $found -ne 0 ]; }; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi
}
check_init "the init script sweeps every resolvable configuration" 'findAll \{ it\.canBeResolved \}' present
check_init "the init script also sweeps the buildscript classpath" 'p\.buildscript\.configurations' present
check_init "the init script has no list of configuration names" 'RuntimeClasspath"|\.name in ' absent
check_init "the init script takes lint from the plugin's own tasks (#1285)" 'it\.lintTool\.classpath' present
check_init "and aapt2" 'it\.aapt2\.binaryDirectory' present
check_init "the init script names no version of them" 'lint-gradle|[0-9]+\.[0-9]+\.[0-9]+' absent
# The builds after the download step run offline, so a file it misses fails them every time (#1285).
workflows="$here/../.github/workflows"
for build in "ci.yml testDebugUnitTest testReleaseUnitTest assembleDebug assembleRelease" "release-player.yml assembleRelease"; do
  if grep -Fxq "        run: ./gradlew --no-daemon --offline ${build#* }" "$workflows/${build%% *}"; then echo "ok   ${build%% *} builds the app offline"; else echo "FAIL ${build%% *} does not build the app offline"; fail=1; fi
done
exit $fail
