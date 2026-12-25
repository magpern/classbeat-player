// The mock-ups' longest cue is one the contract can carry (issue #1359).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("the companion mock-ups' cues", () => {
  it("are no longer than the contract's cue", () => {
    const limit = /"cue":\s*\{[^}]*?"maxLength":\s*(\d+)/.exec(read("schema/live/v1/companion-state.schema.json"));
    assert.ok(limit, "the contract has no limit for a cue");
    const source = read("docs/design/mockups/companion-pages.js");
    const long = ["LONG_CUE", "WIDE_CUE"].map((name) => [name, new RegExp(`const ${name} = '([^']*)'`).exec(source)![1].length] as const);
    assert.deepEqual(long.filter(([, n]) => n > Number(limit[1])), []);
  });
});
