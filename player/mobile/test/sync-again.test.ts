// When the class list's page syncs by itself on coming back to the front (issue #1179).
import assert from "node:assert/strict";
import { test } from "node:test";
import { maySyncAgain, SYNC_AGAIN_MS } from "../src/modes/sync-again.ts";

test("at most once a minute, never while one is unanswered, and a clock set back counts as passed", () => {
  assert.equal(SYNC_AGAIN_MS, 60_000);
  const at = 1_000_000;
  for (const [after, may] of [[0, false], [59_999, false], [60_000, true], [3_600_000, true], [-1, true]] as const) {
    assert.equal(maySyncAgain(at + after, at, 0), may, `${after} ms after`);
    assert.equal(maySyncAgain(at + after, at, 1), false, `${after} ms after, unanswered`);
  }
});
