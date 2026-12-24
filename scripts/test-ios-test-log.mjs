// Tests scripts/ios-test-log.mjs on made-up xcodebuild output, and runs the `ios` job's own step (#1210 AC7) with a
// fake xcodebuild. No network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { failures, redact } from "./ios-test-log.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const UUID = "124A5207-8557-4449-A3CD-D20DDB70528D";
const SWIFT = "/Users/runner/work/x/player/mobile/ios/App/AppTests";

const LOG = [
  `{ platform:iOS Simulator, arch:arm64, id:${UUID}, OS:18.5, name:iPhone 16 }`,
  "Test Case '-[AppTests.ATests testOne]' started.",
  `${SWIFT}/ATests.swift:12: error: -[AppTests.ATests testOne] : XCTAssertEqual failed: ("a`,
  'b") is not equal to ("c") - the second line',
  "Test Case '-[AppTests.ATests testOne]' failed (0.010 seconds).",
  "an ordinary line after a failed test",
  `${SWIFT}/BTests.swift:40: error: -[AppTests.BTests testTwo] : failed - no answer`,
  "2026-12-23 00:39:06.266135+0000 App[3729:18946] [ProcessSuspension] error: (null)",
  "<unknown>:0: error: -[AppTests.BTests testThree] : uncaught exception",
  "Test Suite 'BTests' failed at 2026-12-23 00:38:56.004.",
  `App/Shell.swift:7: Fatal error: unexpectedly found nil, device 00008030-001A2B3C4D5E6F70`,
  `${SWIFT}/CTests.swift:3:9: error: cannot find 'x' in scope`,
  `${SWIFT}/D.m:3:9: fatal error: 'X.h' file not found`,
  "Test Suite 'All tests' failed at 2026-12-23 00:38:56.005.",
  ...Array.from({ length: 300 }, (_, i) => `later line ${i}`),
  "Failing tests:",
  "\tATests.testOne()",
  "\tBTests.testTwo()",
  "",
  "** TEST FAILED **",
].join("\n");

describe("failures", () => {
  const found = failures(LOG);
  it("has every failed assertion with its file and line, also far above the end of the log", () => {
    for (const want of ["ATests.swift:12: error:", "BTests.swift:40: error:", "<unknown>:0: error:", "Shell.swift:7: Fatal error:", "CTests.swift:3:9: error:", "D.m:3:9: fatal error:"]) assert.ok(found.includes(want), want);
  });
  it("has the rest of a message that goes on over more lines, and no other line", () => {
    assert.match(found, /the second line/);
    assert.doesNotMatch(found, /ordinary line|ProcessSuspension|later line/);
  });
  it("has the failed tests", () => {
    assert.match(found, /testOne\]' failed/);
    assert.match(found, /Failing tests:\n\tATests\.testOne\(\)\n\tBTests\.testTwo\(\)/);
  });
  it("hides device identifiers", () => {
    assert.doesNotMatch(found, /00008030/);
    assert.match(found, /device <id>/);
  });
});

describe("redact", () => {
  it("hides simulator and device identifiers and signed queries, and leaves the rest", () => {
    assert.equal(redact(`id:${UUID}, OS:18.5`), "id:<id>, OS:18.5");
    assert.equal(redact(`udid ${"a1".repeat(20)}`), "udid <id>");
    assert.equal(redact(`name_${UUID}_0.png`), "name_<id>_0.png");
    assert.equal(redact(`udid_00008030-001A2B3C4D5E6F70 old_${"a1".repeat(20)}`), "udid_<id> old_<id>");
    assert.equal(redact(`${"a1".repeat(21)}`), "a1".repeat(21));
    assert.equal(redact("get https://h.test/f?sig=abc&x=1 now"), "get https://h.test/f?<query> now");
    assert.equal(redact("ATests.swift:12: error: 1234 != 5678"), "ATests.swift:12: error: 1234 != 5678");
  });
});

// The step's own script, taken from the workflow, with a fake xcodebuild and xcrun.
function step(status) {
  const dir = mkdtempSync(join(tmpdir(), "ios-log-"));
  try {
    writeFileSync(join(dir, "log"), LOG);
    writeFileSync(join(dir, "xcrun"), '#!/bin/sh\necho "iPhone 16 (x)"\n');
    writeFileSync(join(dir, "xcodebuild"), `#!/bin/sh\ncat "${join(dir, "log")}"\necho "warning on stderr id:${UUID}" >&2\nexit ${status}\n`);
    for (const f of ["xcrun", "xcodebuild"]) chmodSync(join(dir, f), 0o755);
    const workflow = readFileSync(join(HERE, "../.github/workflows/ci.yml"), "utf8");
    const block = /- name: Build and test on the pinned simulator \(no signing\)\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow);
    assert.ok(block, "the iOS test step is in ci.yml");
    const env = { ...process.env, PATH: dir + delimiter + process.env.PATH, RUNNER_TEMP: dir, GITHUB_WORKSPACE: join(HERE, ".."), SIM_NAME: "iPhone 16", SIM_OS: "18.5", IOS_DERIVED_DATA: join(dir, "dd"), IOS_RESULT_BUNDLE: join(dir, "r.xcresult") };
    return spawnSync("bash", ["-e", "-c", block[1].replace(/^ {10}/gm, "")], { env, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("the iOS test step", { skip: process.platform === "win32" }, () => {
  it("shows the end of the log, then every failed assertion, and keeps xcodebuild's status", () => {
    const run = step(65);
    assert.equal(run.status, 65);
    const [tail, report] = run.stdout.split("---- every failed assertion of this run ----");
    assert.match(tail, /\*\* TEST FAILED \*\*/);
    assert.doesNotMatch(tail, /ATests\.swift:12/, "the end of the log alone does not have it");
    assert.match(report, /ATests\.swift:12: error:/);
    assert.match(run.stdout, /warning on stderr id:<id>/);
    assert.ok(!(run.stdout + run.stderr).includes(UUID));
  });
  it("adds no report to a run that passed", () => {
    const run = step(0);
    assert.equal(run.status, 0);
    assert.doesNotMatch(run.stdout, /every failed assertion/);
  });
});

describe("the step that prints WebKit's log", { skip: process.platform === "win32" }, () => {
  const workflow = readFileSync(join(HERE, "../.github/workflows/ci.yml"), "utf8");
  const found = /- name: Show what WebKit said of the page after a failed test\n((?: {8}.*\n)*?) {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow);
  it("runs only after a failure, and for a bounded time", () => {
    assert.match(found[1], /^ {8}if: failure\(\)$/m);
    assert.match(found[1], /^ {8}timeout-minutes: [1-9]$/m);
  });
  it("keeps the newest lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "ios-webkit-"));
    try {
      writeFileSync(join(dir, "xcrun"), `#!/bin/sh
case "$2" in
  list) echo "    iPhone 16 (${UUID}) (Shutdown)" ;;
  spawn) i=0; while [ $i -lt 500 ]; do i=$((i + 1)); echo "[com.apple.WebKit:Layers] line $i of ${UUID}"; done ;;
esac
`);
      chmodSync(join(dir, "xcrun"), 0o755);
      const env = { ...process.env, PATH: dir + delimiter + process.env.PATH, RUNNER_TEMP: dir, GITHUB_WORKSPACE: join(HERE, ".."), SIM_NAME: "iPhone 16", SIM_OS: "18.5" };
      const run = spawnSync("bash", ["-e", "-c", found[2].replace(/^ {10}/gm, "")], { env, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /line 500 of <id>/);
      assert.match(run.stdout, /line 101 of <id>/);
      assert.doesNotMatch(run.stdout, /line 100 of /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the command", () => {
  it("refuses a call it does not know", () => {
    assert.throws(() => execFileSync(process.execPath, [join(HERE, "ios-test-log.mjs")], { stdio: "pipe" }));
  });
});
