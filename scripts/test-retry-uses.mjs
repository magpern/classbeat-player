// The commands that scripts/retry-download.sh may run (#1194). It runs a command up to five times and ends one that
// takes too long, so it is for downloads only, with at most the unpacking that is safe to do again: never a test, a
// build, a system package install or a write. Every line that names
// the script, in any file but the documentation and the scripts' own tests, must be one of these, word for word.
// A new use is added here only when all it does is download.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
const ci = ".github/workflows/ci.yml";
const release = ".github/workflows/release-player.yml";
const sdk = '"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"';
const apt = "bash -c 'apt-get update && apt-get install -y --no-install-recommends --download-only xvfb'";

const LISTED = [
  // The scripts themselves, named in a list of paths.
  [release, "- scripts/retry-download.sh"],
  // Reads of apt, with --download-only: the install after it runs once.
  [ci, `sudo bash scripts/retry-download.sh "the Ubuntu apt mirror, package xvfb" ${apt}`],
  [ci, `sudo bash ../../scripts/retry-download.sh "the Ubuntu apt mirror, package xvfb" ${apt}`],
  [release, `sudo bash ../../scripts/retry-download.sh "the Ubuntu apt mirror, package xvfb" ${apt}`],
  [ci, `bash scripts/retry-download.sh "dl.google.com, Android SDK platform 35 and build tools 34.0.0" ${sdk} "platforms;android-35" "build-tools;34.0.0"`],
  [ci, `bash scripts/retry-download.sh "dl.google.com, Android SDK platform 36 and build tools 36.0.0" ${sdk} "platforms;android-36" "build-tools;36.0.0"`],
  [release, `bash scripts/retry-download.sh "dl.google.com, Android SDK platform 36 and build tools 36.0.0" ${sdk} "platforms;android-36" "build-tools;36.0.0"`],
  [release, `bash scripts/retry-download.sh "dl.google.com, Android SDK build tools 36.0.0" ${sdk} "build-tools;36.0.0"`],
  // Accepting the licences reads the package list; saying yes again changes nothing.
  ...[ci, release].map((file) => [
    file,
    `bash scripts/retry-download.sh --data "dl.google.com, the Android SDK licences" bash -c 'yes | ${sdk} --licenses' >/dev/null`,
  ]),
  // Both pods are local paths: this reads the CDN's index at most.
  [ci, 'run: bash "$GITHUB_WORKSPACE/scripts/retry-download.sh" "cdn.cocoapods.org, pods" pod install'],
  [release, 'bash scripts/retry-download.sh "github.com, refs of main" git fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main'],
  [release, 'refs="$(bash scripts/retry-download.sh --data "github.com, refs of tag $TAG" git ls-remote "$REPO_URL" "refs/tags/$TAG" "refs/tags/$TAG^{}")"'],
  [release, `fetch() { bash scripts/retry-download.sh --data "api.github.com, this repository's releases and files" "$@"; }`],
  ["scripts/fetch-electron.sh", 'bash "$here/retry-download.sh" "github.com $file" node "$electron/install.js"'],
];
// What the release workflow's own `fetch` is put around: reads (gh api is a GET with no -X, -f or --input).
const FETCHED = [
  'fetch gh api --paginate --slurp "repos/$GH_REPO/releases?per_page=100" | jq \'add // []\' >"$RUNNER_TEMP/releases.json"',
  'fetch gh release download "$latest" --pattern SHA256SUMS --output - >"$sums"',
];

// The commands of a file, one per line: whole-line comments out, a line that goes on ("\", or YAML's "run: >-") joined.
function commands(text) {
  const lines = text.replace(/\r/g, "").replace(/^[ \t]*(#|\/\/).*$/gm, "").replace(/\\\n\s*/g, "");
  const folded = lines.replace(/^( *)(?:- )?run: >-?\n((?:\1 .*\n|\s*\n)+)/gm, (_, indent, body) => `${indent}run: ${body.trim().replace(/\s*\n\s*/g, " ")}\n`);
  return folded.split("\n").map((l) => l.trim()).filter(Boolean);
}
const lines = execFileSync("git", ["-C", repo, "grep", "-lE", "--untracked", "retry-download|retry_download", "--", ":!docs", ":!scripts/test-*", ":!*.md"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .flatMap((file) => commands(readFileSync(join(repo, file), "utf8")).map((line) => [file, line]));

describe("scripts/retry-download.sh", () => {
  it("is put around the listed downloads only", () => {
    const uses = lines.filter(([file, line]) => /retry.?download/.test(line) && file !== "scripts/retry-download.sh");
    const key = ([file, line]) => `${file}: ${line}`;
    const listed = new Set(LISTED.map(key));
    for (const use of uses) assert.ok(listed.has(key(use)), `not a listed download: ${key(use)}`);
    const found = new Set(uses.map(key));
    for (const entry of LISTED) assert.ok(found.has(key(entry)), `listed, but not there any more: ${key(entry)}`);
  });
  it("is put around reads only by the release workflow's fetch", () => {
    const uses = lines.filter(([file, line]) => file === release && /(^|[^\w-])fetch\s+[^-]/.test(line) && !/^git fetch|git fetch /.test(line));
    assert.deepEqual(uses.map(([, line]) => line), FETCHED);
  });
  it("has every sdkmanager call in it: each one reaches dl.google.com", () => {
    const calls = lines.filter(([, line]) => /sdkmanager/.test(line));
    assert.ok(calls.length > 0);
    for (const [file, line] of calls) assert.match(line, /^bash scripts\/retry-download\.sh /, `${file}: ${line}`);
  });
  it("sees a use on more than one line, and one in a folded step", () => {
    assert.deepEqual(commands('a \\\n  b\n# c\nrun: >-\n  d\n  e\n'), ["a b", "run: d e"]);
  });
});
