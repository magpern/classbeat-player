#!/usr/bin/env bash
# Tests scripts/check-gradle-checksums.sh with a fake gradlew (no Gradle, no network): it passes only when the build
# refuses the changed library, by name, and it always puts the library back.
# shellcheck disable=SC2016 # the fake gradlew's text, expanded when it runs, not here
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail=0
export GRADLE_USER_HOME="$tmp/home"
library="$GRADLE_USER_HOME/caches/modules-2/files-2.1/a.group/lib/1.0/abc/lib-1.0.jar"
mkdir -p "$(dirname "$library")" "$tmp/project"
printf 'the library' >"$library"
cp "$library" "$tmp/original"
# $1 = case name, $2 = fake gradlew body, $3 = expected exit, $4 = module
run_case() {
  printf '#!/usr/bin/env bash\ncmp -s "%s" "%s" && { echo "the library was not changed"; exit 0; }\n%s\n' "$library" "$tmp/original" "$2" >"$tmp/project/gradlew"
  chmod +x "$tmp/project/gradlew"
  bash "$here/check-gradle-checksums.sh" "$tmp/project" a.group "$4" :app:x >"$tmp/out" 2>&1
  code=$?
  if [ "$code" = "$3" ] && cmp -s "$library" "$tmp/original"; then echo "ok   $1"; else echo "FAIL $1 (exit $code)"; cat "$tmp/out"; fail=1; fi
}
run_case "a build that refuses the changed library" 'echo "Dependency verification failed for configuration x: lib-1.0.jar (a.group:lib:1.0)"; exit 1' 0 lib
run_case "a build that accepts it" 'exit 0' 1 lib
run_case "a build that fails for another reason" 'echo "lib-1.0.jar: compilation failed"; exit 1' 1 lib
run_case "a build that refuses another library" 'echo "Dependency verification failed: other-1.0.jar"; exit 1' 1 lib
missing() { # $1 = case name, $2 = module
  run_case "$1" 'exit 1' 1 "$2"
  if grep -Fq "no library of a.group:$2 in " "$tmp/out" && grep -Fq "build the project first" "$tmp/out"; then echo "ok   it says what to do"; else echo "FAIL $1: no message"; cat "$tmp/out"; fail=1; fi
}
missing "a library that is not in the cache" missing
mkdir -p "$GRADLE_USER_HOME/caches/modules-2/files-2.1/a.group/described/1.0/abc"
touch "$GRADLE_USER_HOME/caches/modules-2/files-2.1/a.group/described/1.0/abc/described-1.0.pom"
missing "a library of which only the description is in the cache" described
run_case "the build is asked for the task, offline" '[ "$*" = "--no-daemon --offline :app:x" ] && echo "Dependency verification failed: lib-1.0.jar"; exit 1' 0 lib
exit "$fail"
