// The phone app's Kotlin writes no output, leaves the process's defaults alone, and calls the origin
// of its build (kotlin-process.ts; ADR 0011 §8, #1171), and each way listed there past it is caught.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { ALLOWED, isApp, JAVA, ORIGIN_MUTATIONS, originOtherwise, ORIGINS, PROCESS_CHECKS, PROCESS_MUTATIONS } from "./kotlin-process.ts";
import { type Check, ktFile, mobileKt, mutationGaps } from "./rule-sources.ts";

const CHECKS: ReadonlyMap<string, Check> = new Map([...PROCESS_CHECKS, [ORIGINS, originOtherwise]]);

test("no app source writes output, changes a default of the process, or calls another origin", () => {
  assert.ok(mobileKt.filter((s) => isApp(s.path)).length > 60);
  for (const [what, check] of CHECKS) assert.deepEqual(mobileKt.filter((s) => check(s.path, s.text)).map((s) => s.path), [], what);
});

test("each form past the checks is caught, in a file that is clean without it", () => {
  const all = [...PROCESS_MUTATIONS, ...ORIGIN_MUTATIONS];
  assert.deepEqual(mutationGaps(all, CHECKS), []);
  assert.deepEqual([...new Set(all.map(([c]) => c)), JAVA].sort(), [...CHECKS.keys()].sort());
});

test("the exception is needed, every build of the app is checked, and a comment or a longer name is no hit", () => {
  for (const [path, text] of ALLOWED) assert.ok(ktFile(path).text.includes(text), path);
  const file = (set: string, name: string): string => join("android", "app", "src", set, "kotlin", name);
  const hits = (path: string, text: string): string[] => [...CHECKS].filter(([, c]) => c(path, text)).map(([what]) => what);
  for (const set of ["main", "debug", "release"]) {
    assert.deepEqual(hits(file(set, "x.kt"), "print(a)"), ["output"], set);
    assert.deepEqual(hits(file(set, "X.java"), ""), [JAVA], set);
  }
  assert.deepEqual(hits(file("test", "x.kt"), "print(a)"), []);
  for (const fine of ["// System.out and Log are never used", "val t = System.nanoTime()", "val d = Dialog(this)", "val blueprint = 1", "SystemClock.elapsedRealtime()", "val a = CookieHandler.getDefault()", "conn.setRequestProperty(a, b)"]) {
    assert.deepEqual(hits(file("main", "x.kt"), fine), [], fine);
  }
});
