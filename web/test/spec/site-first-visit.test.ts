// A first visitor is greeted as one (docs/design/site.md, #1314): "Your session ended" only after
// this page saw a session, and no "Sign out" on the "not here" page unless it did. Fake backend.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { ORIGIN, launchOffline, openSite, traps } from "../lib/site-fake.ts";
import type { FakeSite, Script } from "../lib/site-fake.ts";
import { CONNECT_PATH } from "../lib/site-link-states.ts";

const ID = "3f6d2c1a-8b4e-4f7a-9c2d-1e5a7b9c0d3f";
const NOT_SIGNED_IN = { status: 401, body: { error: "not_signed_in" } } as const;
const CLASSES = { status: 200, body: { classes: [], next: null } } as const;
const ORDINARY = "You sign in at classbeat, then come back to your classes.";

let browser: Browser;
const open = (path: string, script: Script = {}): Promise<FakeSite> => openSite(browser, path, { width: 390, height: 844, script });
const press = (page: Page, name: string): Promise<void> => page.getByRole("button", { name, exact: true }).click();
const follow = (page: Page, name: string): Promise<void> => page.getByRole("link", { name, exact: true }).click();
/** The same address change as Back or a typed link within the page: no load, so the memory stays. */
const visit = (page: Page, path: string): Promise<void> =>
  page.evaluate((p) => {
    history.pushState(null, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);

async function assertOrdinarySignIn(site: FakeSite, line: string = ORDINARY): Promise<void> {
  await site.page.waitForSelector("input[name=email]");
  assert.equal(site.page.url(), `${ORIGIN}/sign-in`);
  assert.equal(await site.page.locator(".note, .plate").count(), 0);
  const text = await site.page.locator("main").innerText();
  assert.equal(await site.page.locator("main .btns + p").first().innerText(), line, "the line under the classbeat button");
  assert.doesNotMatch(text, /session ended|open the page you were on/i);
}

const signOutShown = async (site: FakeSite): Promise<number> => site.page.getByRole("button", { name: "Sign out" }).count();

before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("Your session ended", () => {
  for (const [path, route] of [
    ["/", "GET classes"],
    [`/classes/${ID}`, `GET classes/${ID}`],
    ["/devices", "GET devices"],
    ["/account/data", "GET me"],
  ] as const) {
    it(`is not said to a first visitor of ${path}`, async () => {
      const site = await open(path, { [route]: NOT_SIGNED_IN });
      await assertOrdinarySignIn(site);
      assert.deepEqual((await traps(site.page)).filter((x) => x.kind === "storage"), [], "nothing is stored to tell");
      await site.context.close();
    });
  }

  for (const [path, more] of [
    ["/pair", "To finish pairing, open the pairing page again and type the code your device shows."],
    ["/pair?code=BCDF-GHJK", "To finish pairing, open the pairing page again and type the code your device shows."],
    [CONNECT_PATH, "To finish connecting, start again from the app that sent you here."],
  ] as const) {
    it(`is not said to a first visitor of ${path.split("&")[0]}, who is told what is left to do`, async () => {
      const site = await open(path, { "GET sessions": NOT_SIGNED_IN });
      await assertOrdinarySignIn(site, `${ORDINARY} ${more}`);
      // Nothing of the address stands in the page or is stored.
      assert.doesNotMatch(await site.page.content(), /BCDF|GHJK|code_challenge|st8-/);
      assert.deepEqual((await traps(site.page)).filter((x) => x.kind === "storage"), []);
      await site.context.close();
    });
  }

  it("is gone after a reload of Sign in, which shows the ordinary words", async () => {
    const site = await open("/classes", { "GET classes": CLASSES, "GET devices": NOT_SIGNED_IN });
    await site.page.waitForSelector("nav .a.cur");
    await follow(site.page, "Devices");
    await site.page.waitForSelector(".note");
    await site.page.reload();
    await assertOrdinarySignIn(site);
    await site.context.close();
  });

  it("is said when a session the page saw ends, and no Sign out is left behind", async () => {
    const site = await open("/classes", { "GET classes": CLASSES, "GET devices": NOT_SIGNED_IN });
    await site.page.waitForSelector("nav .a.cur");
    await follow(site.page, "Devices");
    await site.page.waitForSelector(".note");
    assert.match(await site.page.locator(".note").innerText(), /Your session ended/);
    await visit(site.page, "/no-such-page");
    await site.page.waitForSelector("main .btns a");
    assert.equal(await signOutShown(site), 0);
    await site.context.close();
  });

  it("is not said after the person signed out themselves", async () => {
    const site = await open("/classes", { "GET classes": [CLASSES, NOT_SIGNED_IN], "POST sign-out": { status: 204 } });
    await site.page.waitForSelector("nav .a.cur");
    await press(site.page, "Sign out");
    await site.page.waitForSelector(".note");
    await visit(site.page, "/classes");
    await site.page.waitForFunction(() => !document.querySelector(".note") && document.querySelector("input[name=email]") !== null);
    await assertOrdinarySignIn(site);
    await site.context.close();
  });
});

describe('"That page is not here"', () => {
  it("has the name only for a visitor, and makes no request", async () => {
    const site = await open("/no-such-page");
    await site.page.waitForSelector("main .btns a");
    assert.equal(await signOutShown(site), 0);
    assert.equal(await site.page.locator("nav").count(), 0);
    assert.deepEqual(site.api, []);
    await site.context.close();
  });

  it("has Sign out once the page knows someone is signed in, still with no request of its own", async () => {
    const site = await open("/classes", { "GET classes": CLASSES, "POST sign-out": { status: 204 } });
    await site.page.waitForSelector("nav .a.cur");
    await visit(site.page, "/no-such-page");
    await site.page.waitForSelector("main .btns a");
    assert.equal(await signOutShown(site), 1);
    assert.equal(await site.page.locator("nav [aria-current]").count(), 0, "no section is marked");
    assert.deepEqual(site.api.map((a) => a.route), ["GET classes"]);
    await press(site.page, "Sign out");
    await site.page.waitForSelector(".note");
    await visit(site.page, "/no-such-page");
    await site.page.waitForSelector("main .btns a");
    assert.equal(await signOutShown(site), 0, "signed out: the name only");
    await site.context.close();
  });
});
