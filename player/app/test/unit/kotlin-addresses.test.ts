// The phone app's Kotlin holds no address but the listed ones, calls the build's origin alone and follows no redirect
// (kotlin-addresses.ts); its web views get its own pages alone, and each form planted there is caught.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDRESS_CHECKS, ADDRESS_MUTATIONS, ADDRESSES, LOADED, READERS, REDIRECTS } from "./kotlin-addresses.ts";
import { ktFile, mobileKt, mutationGaps } from "./rule-sources.ts";

test("the app's Kotlin holds the listed addresses, calls the build's origin and follows no redirect", () => {
  for (const [what, check] of ADDRESS_CHECKS) assert.deepEqual(mobileKt.filter((s) => check(s.path, s.text)).map((s) => s.path), [], what);
  for (const list of [ADDRESSES, REDIRECTS, LOADED, READERS]) for (const [path, lines] of list) for (const l of lines) assert.ok(ktFile(path).text.includes(l), `${path}: ${l}`);
});

test("each planted address, redirect and changed step is caught, in a file that is clean without it", () => {
  assert.deepEqual(mutationGaps(ADDRESS_MUTATIONS, ADDRESS_CHECKS), []);
  assert.deepEqual([...new Set(ADDRESS_MUTATIONS.map(([c]) => c))].sort(), [...ADDRESS_CHECKS.keys()].sort());
});
