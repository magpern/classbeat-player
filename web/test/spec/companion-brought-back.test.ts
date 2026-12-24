// The companion page (/control) brought back by the browser (Back and Forward): it asks again
// whether this browser is signed in and whether its token still counts, and shows nothing of what
// it showed before (docs/design/site.md, "A page that the browser brings back"). In a browser that
// keeps pages, on the fake live process.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { CLOSE_REFUSED } from "../../src/companion/core/session.ts";
import { awayAndBack, comeBack, framesSince, leave, linesNow, watchBroughtBack } from "../lib/brought-back.ts";
import { ORIGIN, openCompanion } from "../lib/companion-fake.ts";
import type { Fake, OpenOptions } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";
import { launchOffline } from "../lib/site-fake.ts";

const TOKEN = `cbp_ctl_${SECRET43}`;
const STATE = examples("companion-state", "valid").find((e) => e.name.endsWith("/following-locked.json"))?.value;
const ELSEWHERE = `${ORIGIN}/sign-in`;

let browser: Browser;
before(async () => {
  browser = await launchOffline({ keepsPages: true });
});
after(async () => {
  await browser.close();
});

/**
 * An init script: the page's live connections, kept in the page and driven by the test. The routed
 * WebSocket of the fake (companion-fake.ts) is closed by the driver at every navigation, a page
 * brought back included, so it cannot be used here.
 */
function socketStandIn(): void {
  class Socket {
    static readonly OPEN = 1;
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((m: { data: string }) => void) | null = null;
    onclose: ((c: { code: number }) => void) | null = null;
    readonly sent: string[] = [];
    constructor() {
      sockets.push(this);
    }
    send(text: string): void {
      this.sent.push(text);
    }
    close(): void {
      this.readyState = 3;
    }
  }
  const sockets: Socket[] = [];
  Object.assign(globalThis, { WebSocket: Socket, __sockets: sockets });
}
interface Driven {
  readonly __sockets: { readyState: number; readonly sent: readonly string[]; onopen(): void; onmessage(m: { data: string }): void; onclose(c: { code: number }): void }[];
}
/** Opens the newest connection and gives it `messages`, or closes it with `code`; returns how many connections there were. */
const connection = (page: Page, o: { readonly messages?: readonly unknown[]; readonly code?: number }): Promise<number> =>
  page.evaluate(({ messages, code }) => {
    const all = (globalThis as unknown as Driven).__sockets;
    const s = all[all.length - 1];
    if (messages) {
      s.readyState = 1;
      s.onopen();
      for (const m of messages) s.onmessage({ data: JSON.stringify(m) });
    }
    if (code !== undefined) s.onclose({ code });
    return all.length;
  }, o);
const WELCOME = { v: 1, type: "welcome", role: "controller", slot: 1, hostConnected: true };

/** Opened, then loaded once more so that the init scripts run ahead of the page's own. */
async function open(o: Partial<OpenOptions>): Promise<{ f: Fake; answers: { signedIn?: boolean; sessionsAfter?: Promise<void> } }> {
  const answers = { width: 390, height: 844, kept: true, ...o };
  const f = await openCompanion(browser, answers);
  await f.context.addInitScript(watchBroughtBack);
  await f.context.addInitScript(socketStandIn);
  await f.page.reload();
  return { f, answers };
}

/** Steering a class, then away and Back: the lines the class had on screen. */
async function steeringThenBack(f: Fake): Promise<string[]> {
  const waiting = await linesNow(f.page);
  assert.equal(await connection(f.page, { messages: [WELCOME, STATE] }), 1);
  await f.page.waitForSelector(".run .count");
  const lines = (await linesNow(f.page)).filter((l) => !waiting.includes(l));
  assert.ok(lines.length > 0);
  await awayAndBack(f.page, ELSEWHERE);
  await f.page.waitForSelector("text=Connecting to the class");
  return lines;
}
async function assertNothingOf(f: Fake, lines: readonly string[]): Promise<void> {
  const frames = await framesSince(f.page);
  assert.deepEqual(frames[0].lines, [], "the page the browser kept shows nothing");
  assert.deepEqual(frames.flatMap((x) => x.lines).filter((l) => lines.includes(l)), []);
}

describe("the companion page brought back", () => {
  it("signed out meanwhile: no frame says signed in, and Sign in to steer follows with the class code kept", async () => {
    const { f, answers } = await open({ signedIn: true });
    await f.page.waitForSelector("text=Signed in on this phone");
    await f.page.fill("#class-code", "BCDF-GHJK");
    answers.signedIn = false;
    const asked = f.api.length;
    await awayAndBack(f.page, ELSEWHERE);
    await f.page.waitForSelector("text=Sign in to steer");
    const frames = await framesSince(f.page);
    assert.deepEqual(frames[0].lines, []);
    assert.ok(frames.every((x) => !x.lines.includes("Signed in on this phone")));
    assert.equal(await f.page.inputValue("#class-code"), "BCDF-GHJK");
    assert.equal(f.api.length, asked + 1);
    await f.context.close();
  });

  it("as the backend serves it, is not kept: Back is a new load, and says who is signed in now", async () => {
    const { f, answers } = await open({ signedIn: true, kept: false });
    await f.page.waitForSelector("text=Signed in on this phone");
    answers.signedIn = false;
    await awayAndBack(f.page, ELSEWHERE, "loaded");
    await f.page.waitForSelector("text=Sign in to steer");
    assert.equal(await f.page.locator("text=Signed in on this phone").count(), 0);
    await f.context.close();
  });

  it("still signed in: the page is as it was, and a control code that was typed is gone", async () => {
    const { f } = await open({ signedIn: true });
    await f.page.waitForSelector("text=Signed in on this phone");
    const before = await linesNow(f.page);
    await awayAndBack(f.page, ELSEWHERE);
    await f.page.waitForSelector("text=Signed in on this phone");
    assert.deepEqual(await linesNow(f.page), before);
    await f.context.close();
    const out = (await open({ signedIn: false })).f;
    await out.page.fill("#control-code", "BCDF-GHJK");
    await awayAndBack(out.page, ELSEWHERE);
    await out.page.waitForSelector("#control-code");
    assert.equal(await out.page.inputValue("#control-code"), "");
    await out.context.close();
  });

  it("steering a class: nothing of the class shows until the token is welcomed again and the computer tells it", async () => {
    const { f } = await open({ stored: TOKEN });
    await assertNothingOf(f, await steeringThenBack(f));
    assert.equal(await connection(f.page, { messages: [WELCOME, STATE] }), 2, "one new connection, with the same token");
    await f.page.waitForSelector(".run .count");
    await f.context.close();
  });

  it("steering a class with a token that no longer counts: control has ended, and nothing of the class shows", async () => {
    const { f } = await open({ stored: TOKEN });
    const lines = await steeringThenBack(f);
    await connection(f.page, { code: CLOSE_REFUSED });
    await f.page.waitForSelector("[data-action=get_control]");
    await assertNothingOf(f, lines);
    await f.context.close();
  });

  it("an answer from before the page was left does not count", async () => {
    let answerOld = (): void => undefined;
    const old = new Promise<void>((done) => (answerOld = done));
    const { f, answers } = await open({ signedIn: false });
    await f.page.waitForSelector("text=Sign in to steer");
    answers.sessionsAfter = old;
    const asked = f.api.length;
    await f.page.reload();
    assert.equal(f.api.length, asked + 1);
    await leave(f.page);
    answers.sessionsAfter = undefined;
    const answered = f.page.waitForResponse((r) => r.url().endsWith("/api/site/sessions"));
    await comeBack(f.page);
    await answered;
    answers.signedIn = true;
    const late = f.page.waitForResponse((r) => r.url().endsWith("/api/site/sessions"));
    answerOld();
    assert.equal((await late).status(), 200);
    // The page's own turn after the answer: one more request and its answer pass through the same way.
    await f.page.evaluate(() => fetch("/api/site/sessions").then((r) => r.text()));
    await f.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(await f.page.locator("text=Signed in on this phone").count(), 0);
    assert.equal(await f.page.locator("text=Sign in to steer").count(), 1);
    await f.context.close();
  });

  it("nothing of the class is told to a screen reader after the page was left, nor what waited to be told", async () => {
    const { f } = await open({ stored: TOKEN, clock: true });
    await connection(f.page, { messages: [WELCOME, STATE] });
    const told = (): Promise<string | null> => f.page.locator("#spoken").textContent();
    for (let n = 0; n < 40 && !(await told())?.startsWith("Not live"); n += 1) await f.page.clock.runFor(250);
    assert.match((await told()) ?? "", /^Not live/);
    // The class ends at once: its words wait for their turn, and are said whatever comes.
    await connection(f.page, { messages: [{ ...(STATE as object), seq: 9_999, status: "ended" }] });
    await f.page.clock.runFor(300);
    assert.match((await told()) ?? "", /^Not live/);
    await leave(f.page);
    assert.equal(await told(), "");
    await comeBack(f.page);
    const heard = new Set<string>();
    for (let n = 0; n < 40; n += 1) {
      heard.add((await told()) ?? "");
      await f.page.clock.runFor(250);
    }
    assert.deepEqual([...heard].filter((w) => w !== ""), ["Getting the class from the computer"]);
    await f.context.close();
  });
});
