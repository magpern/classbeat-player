// The queue of a page's one live region (src/announce/queue.ts), for whichever page uses it, and
// that it knows no page: it is pure and imports nothing.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { EMPTY_AFTER_MS, firstOf, leastMs, turn, withWaiting } from "../../src/announce/queue.ts";
import type { Say, There, Waiting } from "../../src/announce/queue.ts";
import { impurities } from "../lib/core-purity.ts";

const DIR = join(import.meta.dirname, "..", "..", "src", "announce");

describe("announce: the queue of a live region", () => {
  const item = (kind: "a" | "b", words: string, key?: string, order?: number): Waiting<string, "a" | "b"> => ({ kind, words, still: () => true, key, order });

  it("imports nothing, and only the region's writer touches the page", () => {
    assert.deepEqual(readdirSync(DIR).sort(), ["queue.ts", "region.ts"]);
    assert.deepEqual(impurities("queue.ts", readFileSync(join(DIR, "queue.ts"), "utf8"), /(?!)/), []);
    assert.doesNotMatch(readFileSync(join(DIR, "region.ts"), "utf8"), /\bimport\b/);
  });

  it("one item of a key waits, in its place, with the higher order; without a key each waits", () => {
    let queue = withWaiting<string, "a" | "b">([], item("a", "one", "k", 5));
    queue = withWaiting(queue, item("b", "two"));
    queue = withWaiting(queue, item("b", "two"));
    queue = withWaiting(queue, item("a", "three", "k", 3));
    assert.deepEqual(queue.map((w) => [w.words, w.order]), [["three", 5], ["two", undefined], ["two", undefined]]);
    assert.equal(firstOf(queue, "b")?.words, "two");
    assert.equal(firstOf([], "a"), undefined);
  });

  it("words have their time, then the next is written, or the region is emptied", () => {
    const there: There<string> = { words: "Paused", at: 0, still: (s) => s === "paused" };
    const nothing = (): Say<string> | null => null;
    const next: Say<string> = { words: "Resumed", still: () => true };
    assert.equal(turn(there, "running", leastMs("Paused") - 1, () => next).words, null);
    assert.equal(turn(there, "paused", leastMs("Paused"), () => next).words, "Resumed");
    assert.equal(turn(there, "paused", leastMs("Paused"), nothing).words, null);
    assert.equal(turn(there, "running", leastMs("Paused"), nothing).words, "");
    assert.equal(turn(there, "paused", EMPTY_AFTER_MS, nothing).words, "");
    assert.equal(turn(null, "paused", 0, nothing).words, null);
  });
});
