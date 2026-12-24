// While the companion page asks who is signed in it shows no form, so a signed-in phone never sees
// the form for someone signed out (issue #1311, AC4; companion.md, "Enter the code"). With no
// answer for 3 s the form shows after all. On the fake site, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake, OpenOptions } from "../lib/companion-fake.ts";

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

/** An init script: keeps every heading, key and label the page ever puts in the document. */
function record(): void {
  const seen = new Set<string>();
  (globalThis as unknown as { __seen: Set<string> }).__seen = seen;
  new MutationObserver(() => {
    for (const e of document.querySelectorAll("main .kl, main .who, main label, main .work")) seen.add(e.textContent ?? "");
  }).observe(document, { childList: true, subtree: true });
}
const seen = (page: Page): Promise<string[]> => page.evaluate(() => [...(globalThis as unknown as { __seen: Set<string> }).__seen]);

/** The page, loaded again so that the record runs from its first drawing. */
async function open(o: Partial<OpenOptions>): Promise<Fake> {
  const f = await openCompanion(browser, { width: 390, height: 844, clock: true, ...o });
  await f.context.addInitScript(record);
  await f.page.reload();
  await f.page.waitForSelector("main");
  return f;
}

function held(): { wait: Promise<void>; answer: () => void } {
  let answer = (): void => undefined;
  const wait = new Promise<void>((done) => (answer = done));
  return { wait, answer };
}

describe("the companion page while it asks who is signed in", () => {
  for (const [what, signedIn, shows] of [["signed in", true, "Signed in on this phone"], ["signed out", false, "Sign in to steer"]] as const) {
    it(`${what}: it waits, then shows that form and no other`, async () => {
      const h = held();
      const f = await open({ signedIn, sessionsAfter: h.wait });
      assert.deepEqual(await seen(f.page), ["Loading…"]);
      assert.equal(await f.page.locator("main input, main button").count(), 0);
      await f.page.clock.runFor(2000);
      assert.deepEqual(await seen(f.page), ["Loading…"]);
      h.answer();
      await f.page.waitForSelector(`text=${shows}`);
      const all = await seen(f.page);
      assert.equal(all.includes(signedIn ? "Sign in to steer" : "Signed in on this phone"), false, JSON.stringify(all));
      assert.deepEqual(f.errors, []);
      await f.context.close();
    });
  }

  it("no answer: the form for someone signed out shows after 3 s, and a late yes still counts", async () => {
    const h = held();
    const f = await open({ signedIn: true, sessionsAfter: h.wait });
    await f.page.clock.runFor(2700);
    assert.deepEqual(await seen(f.page), ["Loading…"]);
    await f.page.clock.runFor(700);
    await f.page.waitForSelector("text=Sign in to steer");
    h.answer();
    await f.page.waitForSelector("text=Signed in on this phone");
    await f.context.close();
  });
});
