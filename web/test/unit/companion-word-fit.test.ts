// The smallest size of a key's word (core/word-fit.ts): the K1 floors with 5 % over them.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { minFontPx } from "../../src/companion/core/word-fit.ts";

const cap = (px: number, ratio: number): number => px * ratio;

describe("the smallest size of a key's word", () => {
  it("is the share of the height, by orientation, with 5 % over it", () => {
    assert.ok(Math.abs(cap(minFontPx("minor", "text", 390, 844), 0.67) - 0.019 * 844 * 1.05) < 0.001);
    assert.ok(Math.abs(cap(minFontPx("minor", "text", 844, 390), 0.67) - 0.034 * 390 * 1.05) < 0.001);
    assert.ok(Math.abs(cap(minFontPx("label", "number", 844, 390), 0.8) - 0.027 * 390 * 1.05) < 0.001);
  });

  it("is never under the floor in pixels", () => {
    assert.ok(Math.abs(cap(minFontPx("minor", "number", 360, 500), 0.8) - 12.5 * 1.05) < 0.001);
    assert.ok(Math.abs(cap(minFontPx("label", "text", 360, 500), 0.67) - 10 * 1.05) < 0.001);
  });

  it("is smaller in the condensed face, whose capitals are taller", () => {
    assert.ok(minFontPx("minor", "number", 390, 844) < minFontPx("minor", "text", 390, 844));
  });
});
