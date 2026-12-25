// What the website tells a screen reader (src/site/core/spoken.ts; docs/design/site.md, "What a
// screen reader is told"): which notice is said, when and in which order.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { leastMs } from "../../src/announce/queue.ts";
import { noticeWords, opened, tell } from "../../src/site/core/spoken.ts";
import type { Notice, Told } from "../../src/site/core/spoken.ts";
import { impurities } from "../lib/core-purity.ts";

const notice = (event: number, kind: Notice["kind"], words: string): Notice => ({ event, kind, words });
const PLATE = notice(1, "plate", "You are offline");
const NOTE = notice(2, "note", "Deleted the class");
const WORKING = notice(3, "working", "Loading your classes…");
const COUNT = (words: string): Notice => notice(4, "count", words);

function page(...start: Notice[]) {
  let at = 0;
  let notices: readonly Notice[] = start;
  let told: Told = opened({ at, notices });
  return (next: readonly Notice[] = notices, after = 5000): string | null => {
    notices = next;
    at += after;
    const r = tell(told, { at, notices });
    told = r.told;
    return r.words;
  };
}

describe("site spoken", () => {
  it("its core imports no DOM or I/O", () => {
    const path = fileURLToPath(new URL("../../src/site/core/spoken.ts", import.meta.url));
    assert.deepEqual(impurities(path, readFileSync(path, "utf8")), []);
  });

  it("says nothing for the notices the page opens on", () => {
    const look = page(WORKING);
    assert.equal(look(), null);
    assert.equal(look(), null);
  });

  it("says a notice once, and again for a new event, not for the page drawn again", () => {
    const look = page();
    assert.equal(look([PLATE]), PLATE.words);
    assert.equal(look(), null);
    assert.equal(look([{ ...PLATE }], 100), null, "drawn again");
    // The same words for a new event, though the old one was never seen to go.
    assert.equal(look([notice(9, "plate", PLATE.words)]), PLATE.words);
    assert.equal(look([]), "", "gone: the region is emptied");
    assert.equal(look([PLATE]), PLATE.words);
  });

  it("says the plate, then the note, then the working line, then the count", () => {
    const look = page();
    const all = [COUNT("2 of 12 classes"), WORKING, NOTE, PLATE];
    assert.deepEqual([look(all), look(), look(), look(), look()], [PLATE.words, NOTE.words, WORKING.words, "2 of 12 classes", null]);
  });

  it("does not say what went before its turn, and gives each words their time", () => {
    const look = page();
    assert.equal(look([PLATE, WORKING]), PLATE.words);
    assert.equal(look([PLATE, WORKING], leastMs(PLATE.words) - 1), null);
    assert.equal(look([PLATE], 1), null);
    assert.equal(look(), null);
  });

  it("says the count as it now is, not each one on the way; an empty one is nothing", () => {
    const look = page(COUNT(""));
    assert.equal(look([COUNT("5 of 12 classes")]), "5 of 12 classes");
    assert.equal(look([COUNT("3 of 12 classes")], 100), null);
    assert.equal(look([COUNT("1 of 12 classes")], 100), null);
    assert.equal(look(), "1 of 12 classes");
    assert.equal(look([COUNT("")]), "");
    assert.equal(look([COUNT("1 of 12 classes")]), "1 of 12 classes");
  });

  it("joins a head and its detail with one full stop", () => {
    assert.equal(noticeWords("You are offline", "Check your connection."), "You are offline. Check your connection.");
    assert.equal(noticeWords("Too many tries.", "Wait."), "Too many tries. Wait.");
    assert.equal(noticeWords("No release yet", ""), "No release yet");
    // A status that ends in "…" has its end already (issue #1359).
    assert.equal(noticeWords("Checking…", "Looking for a newer version."), "Checking… Looking for a newer version.");
  });
});
