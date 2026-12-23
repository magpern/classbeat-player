#!/usr/bin/env node
// What the `ios` job shows of xcodebuild's output (#1210 AC7).
//   ios-test-log.mjs --redact < log      copies the text, device identifiers and signed queries hidden
//   ios-test-log.mjs --failures <log>    every failed assertion with its file and line, and the failed tests
// The job shows only the end of the log, which can cut off the assertion that mattered. The second form reads
// the whole log, so none is lost. Both hide the same things.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A simulator's identifier is a UUID; a device's is 8 and 16 hex digits, or 40 on old ones. No letter or digit
// stands directly beside one, but a "_" may.
const alone = (shape) => new RegExp(`(?<![0-9a-z])${shape}(?![0-9a-z])`, "gi");
const HIDDEN = [
  [alone("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"), "<id>"],
  [alone("[0-9a-f]{8}-[0-9a-f]{16}"), "<id>"],
  [alone("[0-9a-f]{40}"), "<id>"],
  [/(https?:\/\/[^\s"'?]+)\?[^\s"']+/g, "$1?<query>"],
];
export const redact = (text) => HIDDEN.reduce((out, [what, by]) => out.replace(what, by), text);

// "<file>:<line>: error: ..." from XCTest and the compiler ("<unknown>:0:" for an uncaught exception), a
// crash's "<file>:<line>: Fatal error: ...", Swift Testing's "recorded an issue at", and the tools' own errors.
const ASSERTION = /^(?:\/|<unknown>|[\w.-]+\/).*?:\d+(?::\d+)?: (?:error|fatal error|Fatal error): |recorded an issue at |^(?:xcodebuild: |ld: )?error: /;
// A message can go on over more lines; it ends where the runner's next line starts.
const NEXT = /^(?:Test Case |Test Suite |Test case |\t Executed |\d{4}-\d\d-\d\d |\*\* |Failing tests:|Restarting after |[◇✔✘] )/;
const FAILED = /^(?:Test Case '.*' failed |Test case '.*' failed |Restarting after )/;
const MORE_LINES = 20;

export function failures(log) {
  const lines = log.split(/\r?\n/);
  const out = [];
  let more = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ASSERTION.test(line)) {
      out.push(line);
      more = MORE_LINES;
    } else if (FAILED.test(line)) {
      out.push(line);
      more = 0;
    } else if (line === "Failing tests:") {
      // xcodebuild's own list, up to the empty line.
      out.push(line);
      while (i + 1 < lines.length && lines[i + 1].trim() !== "") out.push(lines[++i]);
      more = 0;
    } else if (more > 0 && !NEXT.test(line)) {
      out.push(line);
      more--;
    } else {
      more = 0;
    }
  }
  return redact(out.join("\n"));
}

function main([mode, file]) {
  if (mode === "--redact") {
    process.stdout.write(redact(readFileSync(0, "utf8")));
  } else if (mode === "--failures" && file) {
    console.log("---- every failed assertion of this run ----");
    console.log(failures(readFileSync(file, "utf8")) || "none found in the log: see the lines above");
  } else {
    console.error("usage: ios-test-log.mjs --redact | --failures <log>");
    process.exit(2);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
