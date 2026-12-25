// The running clock alone measures nothing on the companion's class view, at any text size, and a
// change that can alter the room for the cue still fits it again (issue #1359; companion.md,
// "Fitting text"). On the fake live process, with a paused clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { FOLLOWING, openAt, send } from "../lib/companion-changes.ts";
import type { State } from "../lib/companion-changes.ts";
import { launchOffline } from "../lib/companion-fake.ts";
import type { Fake } from "../lib/companion-fake.ts";

/** Counts every read of the layout from here on. */
const watch = (f: Fake): Promise<void> =>
  f.page.evaluate(() => {
    const w = globalThis as unknown as { reads: number };
    w.reads = 0;
    const wrap = (proto: object, name: string): void => {
      const d = Object.getOwnPropertyDescriptor(proto, name)!;
      const counted = (of: (...a: unknown[]) => unknown) =>
        function (this: unknown, ...a: unknown[]): unknown {
          w.reads += 1;
          return of.apply(this, a);
        };
      Object.defineProperty(proto, name, d.get ? { ...d, get: counted(d.get) } : { ...d, value: counted(d.value as () => unknown) });
    };
    for (const name of ["scrollHeight", "scrollWidth", "clientHeight", "clientWidth", "getBoundingClientRect", "getClientRects"]) wrap(Element.prototype, name);
    wrap(Range.prototype, "getClientRects");
  });
const reads = (f: Fake): Promise<number> =>
  f.page.evaluate(() => {
    const w = globalThis as unknown as { reads: number };
    const n = w.reads;
    w.reads = 0;
    return n;
  });
const times = (f: Fake): Promise<string> => f.page.evaluate(() => [".count", ".ct .val", ".song .when"].map((s) => document.querySelector(s)!.textContent).join(" "));

const now = FOLLOWING.now as Record<string, unknown>;
const CHANGES: readonly (readonly [string, State])[] = [
  ["another zone name", { ...FOLLOWING, now: { ...now, zone: { number: 4, name: "Sustained threshold climb with standing surges" } } }],
  ["estimated times", { ...FOLLOWING, link: { ...(FOLLOWING.link as object), state: "coasting" } }],
  ["another cue", { ...FOLLOWING, now: { ...now, cue: "Stay seated, push through the climb and keep the cadence." } }],
  ["holding for the next song", { ...FOLLOWING, status: "holding" }],
  ["a song title of another length", { ...FOLLOWING, nextSong: { ...(FOLLOWING.nextSong as object), title: "Another song altogether, a long one" } }],
];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

describe("the companion measures its class view only when something but the clock changes", () => {
  for (const percent of [100, 200] as const) {
    it(`${percent} %: the running clock alone measures nothing`, async () => {
      const f = await openAt(browser, 390, 844, percent, FOLLOWING);
      const before = await times(f);
      await watch(f);
      // Within the 3 s for which a state is live: after it the view says that it is not.
      await f.page.clock.runFor(2000);
      assert.notEqual(await times(f), before, "the clock did not run: the case shows nothing");
      assert.equal(await reads(f), 0);
      await f.context.close();
    });

    it(`${percent} %: each change that can alter the cue's room fits it again`, async () => {
      const f = await openAt(browser, 390, 844, percent, FOLLOWING);
      await watch(f);
      const unmeasured: string[] = [];
      for (const [what, state] of CHANGES) {
        await send(f, FOLLOWING);
        await reads(f);
        await send(f, state);
        if ((await reads(f)) === 0) unmeasured.push(what);
      }
      assert.deepEqual(unmeasured, []);
      await f.context.close();
    });
  }
});
