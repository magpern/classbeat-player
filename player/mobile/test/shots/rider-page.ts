// Rider mode's page as shipped, in headless Chrome, driven for the tests of issue #1199 (phone-page.ts
// has the build and the bridge). Native code's live session is a stand-in the test answers by hand:
// nothing is answered until the test says so, and what it answers after a leave still reaches the page,
// which real native code would hold back, so the page is shown to ignore it by itself. The clock is
// paused. No device, no network, no account.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Locator } from "playwright-core";
import { NUMBERS_KEY } from "../../src/rider/numbers.ts";
import { MOBILE, openPhonePage, type PhonePage, settle } from "./phone-page.ts";

export type Platform = "web" | "ios";
/** The Android app's page and the iOS app's: the same bundle, which only native code's platform tells apart. */
export const PLATFORMS: readonly (readonly [name: string, platform: Platform])[] = [["Android", "web"], ["iOS", "ios"]];
export const PHONE = [390, 844] as const;

interface StandIn {
  __joins: ((answer: unknown) => void)[];
  __waits: ((event: unknown) => void)[];
  __said: string[];
  __awake: number;
  __fontsHeard: number;
}

const SETUP = `
  window.__joins = [];
  window.__waits = [];
  window.__rider = {
    join: () => new Promise((resolve) => window.__joins.push(resolve)),
    receive: () => new Promise((resolve) => window.__waits.push(resolve)),
  };
  // The screen wake lock, counted: 1 while the page holds it.
  window.__awake = 0;
  Object.defineProperty(navigator, "wakeLock", { value: { request: async () => {
    window.__awake++;
    return { release: async () => void window.__awake--, addEventListener() {} };
  } } });
  // Who listens for fonts: a class view does until it is let go of.
  window.__fontsHeard = 0;
  for (const [name, by] of [["addEventListener", 1], ["removeEventListener", -1]]) {
    const own = document.fonts[name];
    document.fonts[name] = function (type, ...rest) {
      if (type === "loadingdone") window.__fontsHeard += by;
      return own.call(this, type, ...rest);
    };
  }
  // What a screen reader is told: the words put into any live region, by its role. The page has one, #spoken,
  // a status; any other would show here as a second saying. Emptying a region tells nothing.
  window.__said = [];
  new MutationObserver((changes) => {
    const LIVE = "[role=alert], [role=status]";
    const say = (e) => {
      const words = e.textContent.replace(/\u00a0$/, "");
      if (words !== "") window.__said.push(e.getAttribute("role") + ": " + words);
    };
    const regions = new Set();
    for (const c of changes) {
      const around = (c.target instanceof Element ? c.target : c.target.parentElement)?.closest(LIVE);
      if (around) regions.add(around);
      for (const n of c.addedNodes) if (n instanceof Element) for (const e of [n, ...n.querySelectorAll("*")]) if (e.matches(LIVE)) regions.add(e);
    }
    for (const e of regions) if (e.isConnected) say(e);
  }).observe(document, { childList: true, subtree: true, characterData: true });
`;

const example = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(MOBILE, "..", "..", "schema", "live", "v1", "examples", name), "utf8")) as Record<string, unknown>;
export const WELCOME = example("welcome-rider/valid/host-in.json");
export const WELCOME_AWAY = example("welcome-rider/valid/host-away.json");
export const RUNNING = example("rider-state/valid/running-three-coming.json");
export const DONE = { ...RUNNING, status: "ended", seq: 13 };
export const ENDED = example("ended/valid/host-ended.json");
export const DROPPED = example("ended/valid/dropped.json");
export const LOST = 1006;

export class Rider {
  readonly p: PhonePage;
  constructor(p: PhonePage) {
    this.p = p;
  }

  static async open(browser: Browser, dir: string, platform: Platform, size: readonly [number, number] = PHONE, phone = false, answers: Record<string, unknown> = {}): Promise<Rider> {
    const r = new Rider(await openPhonePage(browser, dir, "rider.html", size, { instructorWay: { way: "lock" }, open: { result: "opening" }, leave: { result: "left" }, ...answers }, platform, SETUP, phone));
    await r.settle();
    return r;
  }

  get page() {
    return this.p.page;
  }

  async settle(): Promise<void> {
    await settle(this.page);
    await settle(this.page);
  }

  async run(ms: number): Promise<void> {
    await this.page.clock.runFor(ms);
    await this.settle();
  }

  key(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  async tap(name: string): Promise<void> {
    await this.key(name).tap();
    await this.settle();
  }

  /** Step 1 and step 2 filled in, with Remember on. */
  async fill(nickname = "Anna"): Promise<void> {
    await this.page.fill("#rider-code", "KXPDRMTB");
    await this.tap("Continue");
    await this.page.fill("#rider-nickname", nickname);
    await this.page.fill("#rider-ftp", "250");
    await this.page.fill("#rider-hrmax", "185");
    await this.page.getByRole("switch").tap();
  }

  async join(nickname?: string): Promise<void> {
    await this.fill(nickname);
    await this.tap("Join the class");
  }

  /** Answers the join asked `nth` (the last one if not said). */
  async answer(reply: unknown = { result: "joined" }, nth = -1): Promise<void> {
    await this.page.evaluate(([a, n]) => (window as unknown as StandIn).__joins.at(n as number)!(a), [reply, nth] as const);
    await this.settle();
  }

  /** An event from native code to the `receive` that waits; `nth` picks another one. */
  async event(e: unknown, nth = -1): Promise<void> {
    await this.page.evaluate(([x, n]) => (window as unknown as StandIn).__waits.at(n as number)!(x), [e, nth] as const);
    await this.settle();
  }
  frame = (msg: unknown, nth?: number): Promise<void> => this.event({ kind: "frame", text: JSON.stringify(msg) }, nth);
  closed = (code: number): Promise<void> => this.event({ kind: "closed", code });
  back = (): Promise<void> => this.event({ kind: "back" });

  /** Joined, welcomed, and shown each state in turn. */
  async inClass(...states: unknown[]): Promise<void> {
    await this.join();
    await this.answer();
    await this.frame(WELCOME);
    for (const s of states) await this.frame(s);
  }

  /** The page's native calls so far, by name. */
  async calls(): Promise<string[]> {
    return (await this.p.native()).map((c) => String(c[1]));
  }

  /** What has the focus: a heading or a key by its words, a field by its id, the class view as "the view". */
  focused(): Promise<string> {
    return this.page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return "nothing";
      if (e instanceof HTMLInputElement) return e.id;
      if (e.matches("main")) return "the view";
      return `${e.matches("button") ? "key" : "heading"} ${e.querySelector(".kl")?.textContent ?? e.textContent}`;
    });
  }

  /** What was announced by itself since the last time this was asked. */
  async said(): Promise<string[]> {
    await this.settle();
    return this.page.evaluate(() => (window as unknown as StandIn).__said.splice(0));
  }

  awake(): Promise<number> {
    return this.page.evaluate(() => (window as unknown as StandIn).__awake);
  }

  fontsHeard(): Promise<number> {
    return this.page.evaluate(() => (window as unknown as StandIn).__fontsHeard);
  }

  remembered(): Promise<string | null> {
    return this.page.evaluate((k) => localStorage.getItem(k), NUMBERS_KEY);
  }

  /** The page's texts, fields and keys in the order a keyboard and a screen reader meet them. */
  order(): Promise<string[]> {
    return this.page.evaluate(() =>
      [...document.querySelectorAll("main *")]
        .filter((e) => e.matches("p, h1, .plate, .work, .err-line, input, button, .top, .gel, .clock, .effort, .coming, .strip .sl:not([hidden])"))
        .map((e) => (e instanceof HTMLInputElement ? e.id : e.matches("button") ? `[${e.querySelector(".kl")!.textContent}]` : e.matches(".top, .clock, .effort, .coming") ? `.${e.classList[0]}` : (e.textContent ?? ""))),
    );
  }

  /** Tab from the top of the page until `name` has the focus; every stop on the way, with it last. */
  async tabTo(name: string): Promise<string[]> {
    const stops: string[] = [];
    while (stops.at(-1) !== `key ${name}`) {
      assert.ok(stops.length < 12, `no "${name}" by Tab: ${stops.join(", ")}`);
      await this.page.keyboard.press("Tab");
      stops.push(await this.focused());
    }
    return stops;
  }

  async close(): Promise<void> {
    assert.deepEqual([this.p.errors, this.p.external], [[], []]);
    await this.p.close();
  }
}
