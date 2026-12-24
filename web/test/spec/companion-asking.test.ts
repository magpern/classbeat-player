// While the companion page asks who is signed in it shows no form, so a signed-in phone never sees
// the form for someone signed out (issue #1311, AC4; companion.md, "Enter the code"), whichever way
// it comes to that page. With no answer for 3 s the form shows after all, and a later one leaves a
// form alone that is in use. On the fake site, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { heard, listen } from "../lib/heard.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake, OpenOptions } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";
import { observed } from "../lib/text-size.ts";

const TOKEN = `cbp_ctl_${SECRET43}`;
const STATE = examples("companion-state", "valid").find((e) => e.name.endsWith("/following-locked.json"))?.value;
const REFUSED = { control: [{ status: 403, body: { error: "invalid_code" } }] } as const;
const CHECKING = "Checking your sign-in…";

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
      assert.deepEqual(await seen(f.page), [CHECKING]);
      assert.equal(await f.page.locator("main input, main button").count(), 0);
      await f.page.clock.runFor(2000);
      assert.deepEqual(await seen(f.page), [CHECKING]);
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
    assert.deepEqual(await seen(f.page), [CHECKING]);
    await f.page.clock.runFor(700);
    await f.page.waitForSelector("text=Sign in to steer");
    h.answer();
    await f.page.waitForSelector("text=Signed in on this phone");
    await f.context.close();
  });

  /** A signed-in phone that came in with its tab's token, 4 s in; the next answer is held. */
  async function steering(): Promise<{ f: Fake; answer: () => void }> {
    const h = held();
    const o = { width: 390, height: 844, clock: true, stored: TOKEN, signedIn: true, sessionsAfter: undefined as Promise<void> | undefined };
    const f = await openCompanion(browser, o);
    await f.context.addInitScript(record);
    await f.page.waitForSelector("text=Connecting to the class");
    for (let i = 0; i < 300 && !f.live.sent.length; i += 1) await new Promise((done) => setTimeout(done, 20));
    await f.page.clock.runFor(4000);
    await f.page.evaluate(record);
    o.sessionsAfter = h.wait;
    return { f, answer: h.answer };
  }

  /** Back on the entry page: it waits, however long ago the page was loaded, then shows the signed-in form. */
  async function waitsThenSignedIn(f: Fake, answer: () => void): Promise<void> {
    await f.page.waitForSelector(`text=${CHECKING}`);
    await f.page.clock.runFor(2000);
    assert.equal(await f.page.locator("main input, main [data-action=control]").count(), 0);
    answer();
    await f.page.waitForSelector("text=Signed in on this phone");
    assert.equal((await seen(f.page)).includes("Sign in to steer"), false);
    assert.deepEqual(f.errors, []);
    await f.context.close();
  }

  it("Cancel on Connecting waits", async () => {
    const { f, answer } = await steering();
    await f.page.click("[data-action=cancel]");
    await waitsThenSignedIn(f, answer);
  });

  for (const [what, reason] of [["a dropped phone", "dropped"], ["an ended session", "host_ended"]] as const) {
    it(`Get control again on ${what} waits`, async () => {
      const { f, answer } = await steering();
      f.live.send({ v: 1, type: "welcome", role: "controller", slot: 1, hostConnected: true });
      f.live.send(STATE);
      f.live.send({ v: 1, type: "ended", reason });
      await f.page.click("[data-action=get_control]");
      await waitsThenSignedIn(f, answer);
    });
  }

  const away = (page: Page): Promise<void> => page.evaluate(() => void dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  const back = (page: Page): Promise<void> => page.evaluate(() => void dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

  it("brought back, long after it was loaded, it waits again", async () => {
    const h = held();
    const o = { width: 390, height: 844, clock: true, signedIn: true, sessionsAfter: undefined as Promise<void> | undefined };
    const f = await openCompanion(browser, o);
    await f.page.waitForSelector("text=Signed in on this phone");
    await f.page.clock.runFor(4000);
    o.sessionsAfter = h.wait;
    await away(f.page);
    await f.page.evaluate(record);
    await back(f.page);
    await waitsThenSignedIn(f, h.answer);
  });

  for (const [what, use] of [
    ["typed in", async (page: Page): Promise<void> => page.fill("#class-code", "BCDF")],
    ["with the focus in it", async (page: Page): Promise<void> => page.focus("[data-action=control]")],
  ] as const) {
    it(`a late yes leaves a form alone that is ${what}`, async () => {
      const h = held();
      const f = await open({ signedIn: true, sessionsAfter: h.wait });
      await f.page.clock.runFor(3400);
      await f.page.waitForSelector("text=Sign in to steer");
      await use(f.page);
      const answered = f.page.waitForResponse((r) => r.url().endsWith("/api/site/sessions"));
      h.answer();
      await answered;
      await f.page.clock.runFor(1000);
      assert.equal(await f.page.locator("text=Sign in to steer").count(), 1);
      assert.equal((await seen(f.page)).includes("Signed in on this phone"), false);
      await f.context.close();
    });
  }

  it("only the answer to the latest time it asked counts", async () => {
    const first = held();
    const second = held();
    // A code from the address gets a token while the first question is out; Cancel then asks again.
    const o = { width: 390, height: 844, clock: true, signedIn: false, sessionsAfter: first.wait, hash: "#BCDF-GHJK.LMNP-QRST", answers: { control: [{ status: 200, body: { controllerToken: TOKEN } }] } };
    const f = await openCompanion(browser, o);
    await f.page.waitForSelector("text=Connecting to the class");
    const asked = (): number => f.api.filter((a) => a.url.endsWith("/api/site/sessions")).length;
    for (let i = 0; i < 300 && asked() < 1; i += 1) await new Promise((done) => setTimeout(done, 20));
    o.sessionsAfter = second.wait;
    await f.page.click("[data-action=cancel]");
    await f.page.waitForSelector(`text=${CHECKING}`);
    for (let i = 0; i < 300 && asked() < 2; i += 1) await new Promise((done) => setTimeout(done, 20));
    assert.equal(asked(), 2);
    // The first answer comes late, and says "not signed in".
    const answered = f.page.waitForResponse((r) => r.url().endsWith("/api/site/sessions"));
    first.answer();
    await answered;
    await f.page.clock.runFor(1000);
    assert.equal(await f.page.locator(`text=${CHECKING}`).count(), 1, "the earlier answer counted");
    assert.equal(await f.page.locator("main input, main [data-action=control]").count(), 0);
    o.signedIn = true;
    second.answer();
    await f.page.waitForSelector("text=Signed in on this phone");
    assert.deepEqual(f.errors, []);
    await f.context.close();
  });

  it("a code from the address that failed, signed in: said with its form, with the words and a field on the page", async () => {
    const h = held();
    const f = await openCompanion(browser, { width: 390, height: 844, clock: true, signedIn: true, sessionsAfter: h.wait, hash: "#BCDF-GHJK.LMNP-QRST", answers: REFUSED });
    await listen(f.page);
    for (let i = 0; i < 300 && !f.api.some((a) => a.url.endsWith("/api/live/control")); i += 1) await new Promise((done) => setTimeout(done, 20));
    await f.page.clock.runFor(1500);
    assert.equal(await f.page.locator(`text=${CHECKING}`).count(), 1);
    assert.deepEqual((await heard(f.page)).filter(Boolean), [], "said before it is shown");
    h.answer();
    await f.page.waitForSelector("#control-code-error");
    await f.page.waitForSelector("text=Signed in on this phone");
    assert.equal(await f.page.inputValue("#control-code"), "LMNP-QRST");
    assert.equal(await f.page.locator("[data-action=control]").count(), 2, "Steer this class and Get control");
    await f.page.clock.runFor(500);
    const said = await heard(f.page);
    assert.equal(said.filter((w) => w.startsWith("That did not work")).length, 1, JSON.stringify(said));
    // Typing another code takes the words away and keeps the field.
    await f.page.fill("#control-code", "BCDF");
    assert.equal(await f.page.locator("#control-code-error").count(), 0);
    assert.equal(await f.page.locator("#control-code").count(), 1);
    await f.context.close();
  });

  it("a page without the class fits its keys again when a font arrives late", async () => {
    let release = (): void => undefined;
    const late = new Promise<"serve">((done) => (release = () => done("serve")));
    const f = await openCompanion(browser, {
      width: 360,
      height: 640,
      mobile: true,
      font: () => late,
      css: ':root { --face-text: "Atkinson Hyperlegible", monospace; --face-number: "Big Shoulders Display", monospace; }',
    });
    await f.page.waitForSelector("text=Sign in to steer");
    await f.page.evaluate(() => document.documentElement.style.setProperty("-webkit-text-size-adjust", "200%"));
    await observed(f.page);
    const fitted = (): Promise<string> => f.page.evaluate(() => [...document.querySelectorAll(".key .kl")].map((w) => `${w.className} ${w.getAttribute("style")}`).join(" | "));
    const early = await fitted();
    release();
    await f.page.waitForFunction(() => document.fonts.status === "loaded");
    const after = await fitted();
    await f.page.evaluate(() => void dispatchEvent(new Event("resize")));
    assert.equal(after, await fitted(), "stale after the fonts came");
    assert.notEqual(after, early, "the fallback face gave the same fit: the case shows nothing");
    await f.context.close();
  });
});
