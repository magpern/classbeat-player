// What a sync does about damaged classes, step by step (core/sync/mend-policy.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { mendNext } from "../../src/core/sync/mend-policy.ts";

const next = (damaged: string[], notUpdated: string[], asked: string[], markers: string[]) => mendNext({ damaged: new Set(damaged), notUpdated: new Set(notUpdated) }, { asked: new Set(asked), markers: new Set(markers) });

test("each damaged class is asked for once, in their order, before anything else", () => {
  assert.deepEqual(next(["b", "a"], ["c"], [], []), { do: "ask", id: "b" });
  assert.deepEqual(next(["b", "a"], ["b"], ["b"], []), { do: "ask", id: "a" });
});

test("a file goes only once its class is a skip marker on disk", () => {
  assert.deepEqual(next(["a"], ["a"], ["a"], []), { do: "commit" });
  assert.deepEqual(next(["a"], ["a"], ["a"], ["a"]), { do: "shed", ids: ["a"] });
});

test("a class damaged again after it was kept in the same sync stays, for the next sync", () => {
  assert.equal(next(["a"], [], ["a"], []), null);
  assert.deepEqual(next(["a", "b"], ["b"], ["a", "b"], ["b"]), { do: "shed", ids: ["b"] });
});

test("markers the sync cleared are written, and with nothing damaged there is nothing to do", () => {
  assert.deepEqual(next([], [], ["a"], ["a"]), { do: "commit" });
  assert.equal(next([], ["a"], [], ["a"]), null);
});
