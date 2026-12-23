// The phone shell's Kotlin names no network, socket or system-call class it is not listed for
// (kotlin-network.ts; ADR 0011 §8), and every way listed there to do it anyway is caught.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { goesRound, NAMED, NAMES_BY_FILE, namesNetwork, namesSocket, NETWORK_MUTATIONS, ROUNDS, SOCKETS, SOCKETS_BY_FILE, unusedNames } from "./kotlin-network.ts";
import { type Check, ktFile, mobileKt, mutationGaps } from "./rule-sources.ts";

const CHECKS: ReadonlyMap<string, Check> = new Map([
  [NAMED, namesNetwork],
  [SOCKETS, namesSocket],
  [ROUNDS, goesRound],
]);

test("every Kotlin file names only the network, socket and system-call classes it is listed for", () => {
  assert.ok(mobileKt.length > 100);
  for (const [what, check] of CHECKS) assert.deepEqual(mobileKt.filter((s) => check(s.path, s.text)).map((s) => s.path), [], what);
});

test("the lists hold no name a file does not use, and no wildcard", () => {
  for (const [path, names] of NAMES_BY_FILE) {
    assert.deepEqual(unusedNames(path, ktFile(path).text), [], path);
    assert.ok(names.every((n) => /^[\w.]+\.\w+$/.test(n)), path);
  }
  for (const [path, words] of SOCKETS_BY_FILE) for (const w of words) assert.match(ktFile(path).text, new RegExp(`\\b${w}\\b`), `${path}: ${w}`);
});

test("each way past the lists is caught, in a file that is clean without it", () => {
  assert.deepEqual(mutationGaps(NETWORK_MUTATIONS, CHECKS), []);
  assert.deepEqual([...new Set(NETWORK_MUTATIONS.map(([c]) => c))].sort(), [...CHECKS.keys()].sort());
});

test("a name listed for one file is refused in another, and a comment or a longer name is no hit", () => {
  const elsewhere = join("android", "app", "src", "main", "kotlin", "x.kt");
  for (const names of NAMES_BY_FILE.values()) for (const n of names) assert.ok(namesNetwork(elsewhere, `val x = ${n}`), n);
  for (const fine of ["// java.net.Socket", "import org.classbeat.player.backend.Calls", "val a = my.java.net", "import android.network.X", "val sunrise = 1"]) {
    assert.ok(!namesNetwork(elsewhere, fine), fine);
  }
});
