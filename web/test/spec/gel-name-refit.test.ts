// The room screen's zone name fitted again in place, with no new snapshot (a tablet turned round, a
// window resized, a font that arrives): whatever step the name takes, every word of a line that shows
// is painted (issue #1359). On the room screen's fixture, offline.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { harnessUrl, launch, newPage, settle } from "../lib/browser.ts";
import { cutLetters } from "../lib/letters.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser.close();
});

/** The fixture at a size, its name replaced by `name`, fitted by a resize. */
async function open(width: number, height: number): Promise<Page> {
  const page = await newPage(browser, { width, height });
  await page.goto(harnessUrl("running"));
  await settle(page);
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  return page;
}

/** Writes the name and the gel's width ("" for its own), then resizes so that the screen fits again. */
async function refit(page: Page, o: { name?: string; narrow?: boolean; size?: readonly [number, number] }): Promise<string> {
  const size = o.size ?? (page.viewportSize()!.width % 2 ? ([1024, 768] as const) : ([1025, 768] as const));
  await page.evaluate(({ name, narrow }) => {
    if (name !== undefined) document.querySelector(".gel-name")!.textContent = name;
    if (narrow !== undefined) document.querySelector<HTMLElement>(".gel")!.style.width = narrow ? "9vw" : "";
  }, o);
  await page.setViewportSize({ width: size[0], height: size[1] });
  await settle(page);
  return page.evaluate(() => (["long", "two"].find((c) => document.querySelector(".gel-name")!.classList.contains(c)) ?? "one"));
}

const unpainted = async (page: Page): Promise<string[]> => (await cutLetters(page, ".gel-name")).filter((p) => p.includes("not painted"));

describe("the zone name fitted again in place", () => {
  const NAME = "Threshold over and under";
  for (const size of [[768, 1024], [1000, 1000]] as const) {
    it(`long to two, from ${size[0]}x${size[1]} to a wide window`, async () => {
      const page = await open(1024, 768);
      assert.equal(await refit(page, { name: NAME, size }), "long");
      assert.equal(await refit(page, { size: [2560, 1080] }), "two");
      assert.deepEqual(await unpainted(page), []);
      await page.context().close();
    });
  }

  it("long and back again, and a changed name", async () => {
    const page = await open(1024, 768);
    assert.equal(await refit(page, { name: "Threshold blocks", narrow: true }), "long");
    assert.equal(await refit(page, { narrow: false }), "two");
    assert.deepEqual(await unpainted(page), []);
    assert.equal(await refit(page, { narrow: true }), "long");
    assert.deepEqual(await unpainted(page), []);
    assert.equal(await refit(page, { name: "Recovery", narrow: false }), "one");
    assert.deepEqual(await unpainted(page), []);
    await page.context().close();
  });

  it("long to one and back", async () => {
    const page = await open(1024, 768);
    assert.equal(await refit(page, { name: "Recovery", narrow: true }), "long");
    assert.equal(await refit(page, { narrow: false }), "one");
    assert.deepEqual(await unpainted(page), []);
    assert.equal(await refit(page, { narrow: true }), "long");
    assert.equal(await refit(page, { narrow: false }), "one");
    assert.deepEqual(await unpainted(page), []);
    await page.context().close();
  });
});
