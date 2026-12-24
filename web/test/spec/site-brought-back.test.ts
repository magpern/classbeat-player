// A page that the browser brings back (Back and Forward) asks again who is signed in, and shows
// nothing of what it showed before (docs/design/site.md, "A page that the browser brings back").
// The backend's header asks the browser not to keep these pages: the first tests serve them with
// it. The next leave it out (`kept`), for a page that a browser keeps all the same: every frame is
// read, from the page exactly as it was kept. What must hold whatever the browser does is checked
// by the events alone. The website and /play, on the fake site.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Browser } from "playwright-core";
import { ADDRESSES, pageOf } from "../../src/site/core/routes.ts";
import { awayAndBack, comeBack, framesSince, leave, linesNow, watchBroughtBack } from "../lib/brought-back.ts";
import { listReply, library as siteLibrary } from "../lib/class-states.ts";
import { heard, listen } from "../lib/heard.ts";
import { CLASS_ID, classScript, entry, listAnswer, NOT_SIGNED_IN } from "../lib/play-fake.ts";
import { library as playLibrary } from "../lib/play-picker-states.ts";
import { BASE_DOC, opened } from "../lib/play-states.ts";
import { ORIGIN, launchOffline, openSite, settled, traps, waitForApi } from "../lib/site-fake.ts";
import type { FakeSite, Reply, Script } from "../lib/site-fake.ts";
import { EMAIL, STATES } from "../lib/site-states.ts";
import type { State } from "../lib/site-states.ts";

const ELSEWHERE = `${ORIGIN}/control`;
const HELD: Reply = { status: 200, hold: true };

let browser: Browser;
before(async () => {
  browser = await launchOffline({ keepsPages: true });
});
after(async () => {
  await browser.close();
});

/** The answers can change while the page is open: `answers` is what the fake reads. */
interface Kept {
  readonly site: FakeSite;
  readonly answers: Record<string, Reply | readonly Reply[]>;
}
async function open(state: Pick<State, "path" | "script" | "steps" | "ready" | "passkey">, kept = true): Promise<Kept> {
  const answers = { ...state.script };
  const site = await openSite(browser, state.path, { width: 390, height: 844, script: answers, passkey: state.passkey, kept, before: `(${watchBroughtBack.toString()})()` });
  await state.steps?.(site.page);
  await site.page.waitForSelector(state.ready);
  return { site, answers };
}
const all = (script: Script | undefined, reply: Reply): Script => Object.fromEntries(Object.keys(script ?? {}).map((k) => [k, reply]));

const PLAY: readonly State[] = [
  { name: "play-picker", path: "/play", script: { "GET classes": listAnswer(playLibrary()) }, ready: ".rows .row" },
  { name: "play-class", path: `/play#${CLASS_ID}`, script: classScript(BASE_DOC), ready: '.controls[data-phase="shown"] [data-action="start"]' },
];
const named = (name: string): State => STATES.find((s) => s.name === name)!;
/** One state of each signed-in page that shows something of the person, and some with a step taken. */
const SIGNED_IN: readonly State[] = [
  ...["classes", "class-details", "class-delete", "devices", "devices-revoke", "pair-found", "link-source", "account-sessions", "account-passkeys", "passkey-rename", "account-links", "account-data", "account-delete-typed"].map(named),
  ...PLAY,
];
/** What is there once the page knows that nobody is signed in. */
const signInShown = (state: State): string => (state.path.startsWith("/play") ? ".btns a[href^='/sign-in']" : "input[name=email]");

describe("a page as the backend serves it is not kept: Back is a new load", () => {
  for (const state of SIGNED_IN) {
    it(`${state.name}: signed out meanwhile, only Sign in is drawn`, async () => {
      const { site, answers } = await open(state, false);
      Object.assign(answers, all(state.script, NOT_SIGNED_IN));
      await awayAndBack(site.page, ELSEWHERE, "loaded");
      await site.page.waitForSelector(signInShown(state));
      assert.equal(await site.page.locator(".note").count(), 0);
      await site.context.close();
    });
  }

  for (const path of ["/classes", "/play"]) {
    it(`${path}: still signed in, drawn from a new answer`, async () => {
      const { site } = await open({ path, script: { "GET classes": listReply(siteLibrary(3)) }, ready: ".rows .row" }, false);
      const before = await linesNow(site.page);
      await awayAndBack(site.page, ELSEWHERE, "loaded");
      await site.page.waitForSelector(".rows .row");
      assert.deepEqual(await linesNow(site.page), before);
      assert.equal(site.api.length, 2);
      await site.context.close();
    });
  }
});

describe("a page brought back after the person signed out elsewhere", () => {
  it("is checked for every signed-in address of the site", () => {
    const signedIn = ADDRESSES.map((a) => a.replace("{id}", CLASS_ID)).filter((a) => pageOf(a).kind === "signed-in");
    const seen = SIGNED_IN.map((s) => s.path.replace(/[?#].*$/, ""));
    assert.deepEqual(signedIn.filter((a) => !seen.includes(a)), []);
  });

  for (const state of SIGNED_IN) {
    it(`${state.name}: shows nothing of the person in any frame, and Sign in follows`, async () => {
      // What the page shows to anyone: while its first answer is awaited, and once it is a 401.
      const waiting = await openSite(browser, state.path, { width: 390, height: 844, script: all(state.script, HELD) });
      await waiting.page.waitForSelector("h1");
      const anyone = new Set(await linesNow(waiting.page));
      await waiting.context.close();
      const visitor = await openSite(browser, state.path, { width: 390, height: 844, script: all(state.script, NOT_SIGNED_IN) });
      await visitor.page.waitForSelector(signInShown(state));
      const signIn = await linesNow(visitor.page);
      for (const l of signIn) anyone.add(l);
      await visitor.context.close();

      const { site, answers } = await open(state);
      assert.ok((await linesNow(site.page)).some((l) => !anyone.has(l)), "the page showed more than it shows to anyone");
      Object.assign(answers, all(state.script, NOT_SIGNED_IN));
      const asked = site.api.length;
      await awayAndBack(site.page, ELSEWHERE);
      await site.page.waitForSelector(signInShown(state));
      const frames = await framesSince(site.page);
      assert.deepEqual(frames[0].lines, [], "the page the browser kept shows nothing");
      assert.deepEqual([...new Set(frames.flatMap((f) => f.lines))].filter((l) => !anyone.has(l)), []);
      assert.deepEqual(await linesNow(site.page), signIn, "the sign-in page, as for a first visitor");
      assert.equal(site.api.length, asked + 1, "one request asked who is signed in");
      assert.deepEqual((await traps(site.page)).filter((t) => t.kind === "storage"), [], "nothing is stored for it");
      await site.context.close();
    });
  }

  it("a page that asks nothing shows no Sign out", async () => {
    const { site } = await open(named("error-not-found-signed-in"));
    assert.equal(await site.page.locator("nav").count(), 1);
    await awayAndBack(site.page, ELSEWHERE);
    await site.page.waitForSelector("main .btns a");
    assert.equal(await site.page.locator("nav").count(), 0);
    assert.ok((await framesSince(site.page)).every((f) => !f.lines.includes("Sign out")));
    await site.context.close();
  });

  it("the sign-in page no longer shows the address that was typed", async () => {
    const { site } = await open(named("sign-in-sent"));
    assert.ok((await linesNow(site.page)).some((l) => l.includes(EMAIL)));
    await awayAndBack(site.page, ELSEWHERE);
    await site.page.waitForSelector("input[name=email]");
    assert.ok((await framesSince(site.page)).every((f) => f.lines.every((l) => !l.includes(EMAIL))));
    await site.context.close();
  });

  it("offline, says so and shows nothing from before", async () => {
    const { site, answers } = await open(named("devices"));
    answers["GET devices"] = { status: 0, fail: true };
    await awayAndBack(site.page, ELSEWHERE);
    await site.page.waitForSelector(".plate");
    assert.ok((await framesSince(site.page)).every((f) => !f.lines.some((l) => l.includes("Studio PC"))));
    await site.context.close();
  });
});

describe("a page brought back while someone is signed in", () => {
  for (const [name, path, first, reply] of [
    ["the classes", "/classes", siteLibrary(), listReply],
    ["/play", "/play", playLibrary(), listAnswer],
  ] as const) {
    it(`${name}: is drawn again from a new answer, at the same place`, async () => {
      const answer = (reply as typeof listReply)(first as ReturnType<typeof siteLibrary>);
      const { site, answers } = await open({ path, script: { "GET classes": answer }, ready: ".rows .row" });
      const before = await linesNow(site.page);
      await site.page.evaluate(() => scrollTo(0, 300));
      const place = await site.page.evaluate(() => scrollY);
      assert.ok(place > 0, "the page is long enough to scroll");
      answers["GET classes"] = { ...answer, hold: true };
      await awayAndBack(site.page, ELSEWHERE);
      // Frames are drawn while the answer is awaited: the place holds in those too.
      await site.page.waitForSelector("main .status", { state: "attached" });
      await site.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await waitForApi(site, 2);
      await site.release();
      await site.page.waitForSelector(".rows .row");
      assert.deepEqual(await linesNow(site.page), before);
      assert.deepEqual([...new Set((await framesSince(site.page)).map((f) => f.scroll))], [place], "the page never jumps");
      assert.equal(await site.page.locator("main").evaluate((m) => m.style.minHeight), "", "the height it was held at is let go of");
      assert.equal(site.api.length, 2);
      await site.context.close();
    });

    it(`${name}: another account's page shows only that account's`, async () => {
      const { site, answers } = await open({ path, script: { "GET classes": (reply as typeof listReply)(first as ReturnType<typeof siteLibrary>) }, ready: ".rows .row" });
      const old = await linesNow(site.page);
      answers["GET classes"] = listAnswer([entry(CLASS_ID, "Another person's class", 1_800_000)]);
      await awayAndBack(site.page, ELSEWHERE);
      await site.page.waitForSelector(".rows .row");
      const now = await linesNow(site.page);
      assert.ok(now.some((l) => l.includes("Another person's class")));
      const titles = (first as readonly { title: string | null }[]).map((c) => c.title).filter((t): t is string => t !== null && old.some((l) => l.includes(t)));
      assert.ok(titles.length > 0);
      assert.deepEqual((await framesSince(site.page)).flatMap((f) => f.lines).filter((l) => titles.some((t) => l.includes(t))), []);
      await site.context.close();
    });
  }

  it("/play: a class that was running starts again from its start, fetched again", async () => {
    const { site } = await open(PLAY[1]);
    // As on a phone with no full screen: Chrome does not keep a page it leaves in full screen.
    await site.page.evaluate(() => (document.documentElement.requestFullscreen = () => Promise.reject(new TypeError("no full screen"))));
    await site.page.click('[data-action="start"]');
    await site.page.waitForSelector(".count");
    await awayAndBack(site.page, ELSEWHERE);
    await opened(site.page);
    assert.equal(await site.page.locator(".count").count(), 0);
    assert.equal(site.api.filter((a) => a.route === `GET classes/${CLASS_ID}`).length, 2);
    await site.context.close();
  });
});

describe("the page is left while an answer is under way", () => {
  for (const [state, route] of [[named("classes"), "GET classes"], [named("devices"), "GET devices"], [named("account-data"), "GET me"], [PLAY[0], "GET classes"], [PLAY[1], `GET classes/${CLASS_ID}`]] as const) {
    it(`${state.name}: that answer never changes the page that comes back`, async () => {
      const reply = state.script?.[route] as Reply;
      const script = { [route]: [{ ...reply, hold: true }, { ...NOT_SIGNED_IN, hold: true }] };
      const site = await openSite(browser, state.path, { width: 390, height: 844, script });
      await waitForApi(site, 1);
      await leave(site.page);
      await comeBack(site.page);
      await waitForApi(site, 2);
      // The old answer first, then the new one.
      await site.release();
      await site.page.waitForSelector(signInShown(state));
      await settled(site);
      assert.equal(await site.page.locator(".note").count(), 0, "the ordinary words: the old answer did not count");
      assert.equal(await site.page.locator(".rows .row, .dev-item, .controls").count(), 0);
      assert.equal(site.api.length, 2);
      await site.context.close();
    });
  }
});

describe("what a screen reader is told of a page that was left", () => {
  for (const path of ["/classes", "/play"]) {
    it(`${path}: nothing said or waiting is kept, the page that comes back is as one just opened, and what follows is said`, async () => {
      const failed: Reply = { status: 500, body: { error: "internal" } };
      const site = await openSite(browser, path, { width: 390, height: 844, clock: true, script: { "GET classes": [failed, { ...failed, hold: true }, { ...failed, hold: true }] } });
      const run = (ms: number): Promise<void> => site.page.clock.runFor(ms);
      const region = (): Promise<string | null> => site.page.locator("#spoken").textContent();
      await site.page.waitForSelector(".plate");
      await run(500);
      assert.match((await region()) ?? "", /^That did not work/);
      // The next words wait for their turn: the second try is under way.
      await site.page.getByRole("button", { name: "Try again" }).click();
      await waitForApi(site, 2);
      await run(500);
      assert.match((await region()) ?? "", /^That did not work/);
      await listen(site.page);
      await leave(site.page);
      assert.equal(await region(), "");
      await run(12_000);
      assert.deepEqual(await heard(site.page), [], "nothing is said while the page is away");
      await comeBack(site.page);
      await waitForApi(site, 3);
      await site.page.waitForSelector("main .status");
      await run(12_000);
      assert.deepEqual(await heard(site.page), [], "its state is not said");
      await site.release();
      await site.page.waitForSelector(".plate");
      await run(12_000);
      const after = await heard(site.page);
      assert.equal(after.length, 1);
      assert.match(after[0]!, /^That did not work/);
      await site.context.close();
    });
  }
});

describe("a page is never left hidden", () => {
  const visible = (site: FakeSite): Promise<string> => site.page.evaluate(() => getComputedStyle(document.body).visibility);

  it("any pageshow after it was left draws and shows it", async () => {
    const { site } = await open(named("classes"));
    await leave(site.page);
    assert.equal(await visible(site), "hidden");
    await comeBack(site.page, false);
    assert.equal(await visible(site), "visible");
    await waitForApi(site, 2);
    await site.page.waitForSelector(".rows .row");
    await site.context.close();
  });

  it("a page that cannot be drawn again is loaded anew", async () => {
    const { site } = await open(named("classes"));
    await leave(site.page);
    await site.page.evaluate(() => {
      document.body.append = () => {
        throw new Error("not drawn");
      };
    });
    await Promise.all([site.page.waitForEvent("load"), comeBack(site.page)]);
    await site.page.waitForSelector(".rows .row");
    assert.equal(await visible(site), "visible");
    assert.equal(site.api.length, 2);
    await site.context.close();
  });

  it("the sign-in page keeps no height from before, and a class's title goes as /play is left", async () => {
    const { site } = await open(named("sign-in"));
    await leave(site.page);
    await comeBack(site.page);
    assert.equal(await site.page.locator("main").evaluate((m) => m.style.minHeight), "");
    await site.context.close();
    const play = (await open(PLAY[1])).site;
    assert.ok((await play.page.title()).includes(BASE_DOC.class.title));
    await leave(play.page);
    assert.ok(!(await play.page.title()).includes(BASE_DOC.class.title));
    await play.context.close();
  });
});
