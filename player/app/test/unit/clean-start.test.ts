// What a package takes from its command line and its environment (core/clean-start.ts, issue #1308).
// packaging/check-hardening.ts holds the same of every real package.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NOT_TAKEN_SWITCHES, NOT_TAKEN_VARIABLES } from "../../packaging/report.ts";
import { cleanStart, helperEnvironment, STARTED_AGAIN, takesVariable } from "../../src/core/clean-start.ts";
import type { Started } from "../../src/core/clean-start.ts";
import { REPO } from "./fixtures.ts";

const SRC = join(REPO, "player", "app", "src");
const clean: Started = { platform: "linux", args: ["--user-data-dir=/d"], names: ["HOME", "LANG", "PLAYER_BACKEND_ORIGIN"], unsandboxed: false };

test("a package with only what it takes goes on as it is", () => {
  // Set by the framework in the process itself, before the app's first line.
  assert.deepEqual(cleanStart({ ...clean, names: ["HOME", "SET_SINCE"], namesAtStart: ["HOME"] }), { drop: ["SET_SINCE"], then: "go", args: [] });
  for (const platform of ["linux", "darwin", "win32"]) assert.deepEqual(cleanStart({ ...clean, platform, names: ["PATH", "HTTPS_PROXY"] }), { drop: [], then: "go", args: [] });
  assert.deepEqual(cleanStart({ ...clean, args: [...clean.args, STARTED_AGAIN] }), { drop: [], then: "go", args: [] });
  // No switch, so nothing reads it.
  assert.deepEqual(cleanStart({ ...clean, args: ["/a/file.json", ""] }), { drop: [], then: "go", args: [] });
});

test("any switch that is not listed starts the package again with the listed ones only", () => {
  const forms = ["--no-sandbox", "-no-sandbox", "--NO-SANDBOX", "--no-sandbox=1", " --no-sandbox", "\u0085--no-sandbox", "\ufeff\t-x", "--", "-", "--user-data-dir", "--user-data-dir=", "--user-data-dirs=/d", "--User-Data-Dir=/e", "--started-again=1", ...NOT_TAKEN_SWITCHES];
  for (const form of forms) assert.deepEqual(cleanStart({ ...clean, args: ["a", form, ...clean.args] }), { drop: [], then: "again", args: ["--user-data-dir=/d", STARTED_AGAIN] }, form);
  assert.equal(cleanStart({ ...clean, args: ["/no-sandbox"] }).then, "go", "a path");
  assert.equal(cleanStart({ ...clean, platform: "win32", names: [], args: ["/no-sandbox"] }).then, "again", "a switch on Windows");
});

test("Linux: any variable that is not listed starts the package again without it", () => {
  for (const name of ["SOMETHING", "_", "home", "", ...Object.keys(NOT_TAKEN_VARIABLES)]) {
    assert.deepEqual(cleanStart({ ...clean, names: ["HOME", name], namesAtStart: ["HOME", name] }), { drop: [name], then: "again", args: ["--user-data-dir=/d", STARTED_AGAIN] }, name);
    // The framework has taken it out of the process since.
    assert.equal(cleanStart({ ...clean, names: ["HOME"], namesAtStart: ["HOME", name] }).then, "again", name);
  }
});

test("macOS and Windows: a variable that is not listed is taken out; one that is read before the app starts it again", () => {
  for (const platform of ["darwin", "win32"]) assert.deepEqual(cleanStart({ ...clean, platform, names: ["PATH", "SOMETHING"] }), { drop: ["SOMETHING"], then: "go", args: [] });
  for (const name of [...Object.keys(NOT_TAKEN_VARIABLES).filter((n) => n !== "NOT_A_VARIABLE_OF_ANYONE" && n !== "LD_LIBRARY_PATH"), "ELECTRON_RUN_AS_NODE", "NODE_USE_SYSTEM_CA", "CHROME_DEVEL_SANDBOX", "SSL_CERT_FILE", "DYLD_INSERT_LIBRARIES", "node_options"]) {
    assert.deepEqual(cleanStart({ ...clean, platform: "darwin", names: ["HOME", name] }), { drop: [name], then: "again", args: ["--user-data-dir=/d", STARTED_AGAIN] }, name);
  }
  assert.deepEqual(cleanStart({ ...clean, unsandboxed: true }).then, "again");
});

test("a package starts again once and never round and round", () => {
  const again = [...clean.args, STARTED_AGAIN];
  assert.equal(cleanStart({ ...clean, args: [...again, "--x"] }).then, "end");
  assert.equal(cleanStart({ ...clean, args: again, names: ["NODE_OPTIONS"] }).then, "end");
  assert.equal(cleanStart({ ...clean, args: again, unsandboxed: true }).then, "end");
  // What it starts again with is always enough to go on.
  const first = cleanStart({ ...clean, args: ["--x", ...clean.args], names: ["HOME", "NODE_OPTIONS", "X"] });
  assert.equal(cleanStart({ ...clean, args: first.args, names: ["HOME", "X"].filter((n) => !first.drop.includes(n)) }).then, "go");
});

test("the names' case counts, except on Windows, which has one variable whatever its case", () => {
  assert.ok(takesVariable("win32", "SYSTEMROOT") && takesVariable("win32", "Path") && takesVariable("win32", "https_Proxy"));
  assert.ok(!takesVariable("linux", "home") && !takesVariable("darwin", "path") && takesVariable("linux", "https_proxy"));
  for (const platform of ["linux", "darwin", "win32"]) for (const name of Object.keys(NOT_TAKEN_VARIABLES)) assert.ok(!takesVariable(platform, name), name);
});

test("a helper gets the system's own variables, and nothing of the app's", () => {
  const env = { HOME: "/h", LANG: "sv", DBUS_SESSION_BUS_ADDRESS: "unix:x", PLAYER_BACKEND_ORIGIN: "https://x.invalid", HTTPS_PROXY: "p", NODE_OPTIONS: "x", OTHER: "1", TZ: undefined };
  assert.deepEqual(helperEnvironment("linux", env), { HOME: "/h", LANG: "sv", DBUS_SESSION_BUS_ADDRESS: "unix:x" });
  assert.deepEqual(helperEnvironment("win32", { SYSTEMROOT: "C:\\Windows", Temp: "t", PSModulePath: "m", ...env }), { SYSTEMROOT: "C:\\Windows", Temp: "t" });
  // Every place that starts a program gives it that environment.
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(SRC, f), "utf8")).filter((t) => t.includes("node:child_process"));
  assert.equal(files.length, 3);
  for (const text of files) assert.match(text, /\b(?:execFile|spawn)\(file, \[\.\.\.args\], forHelper\(options\)[,)]/);
  assert.match(readFileSync(join(SRC, "main", "helper-start.ts"), "utf8"), /\(\{ \.\.\.options, env: helperEnvironment\(process\.platform, process\.env\) \}\);$/m);
});

test("the rule is applied by the first module that main.ts loads, in a package only, and the variables go first", () => {
  const main = readFileSync(join(SRC, "main", "main.ts"), "utf8");
  assert.match(main, /^(?:\/\/[^\n]*\n)*import \{ goesOn, startAgainLater \} from "\.\/clean-start\.ts";\n/);
  const start = readFileSync(join(SRC, "main", "clean-start.ts"), "utf8");
  assert.deepEqual([...start.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["electron", "node:fs", "../core/clean-start.ts"]);
  assert.match(start, /if \(!app\.isPackaged\) return true;/);
  assert.match(start, /for \(const name of names\) delete process\.env\[name\];/);
  assert.match(start, /\n {2}drop\(clean\.drop\);\n {2}if \(clean\.then === "go"\) return true;/);
  // A start after the quit is a person's start: no mark, and nothing that the framework set in this process.
  assert.match(main, /relaunch: startAgainLater,/);
  assert.match(start, /if \(!app\.isPackaged\) return app\.relaunch\(\);\n {2}drop\([^\n]*!takesVariable\([^\n]*\n {2}app\.relaunch\(\{ args: [^\n]*a !== STARTED_AGAIN\) \}\);/);
});
