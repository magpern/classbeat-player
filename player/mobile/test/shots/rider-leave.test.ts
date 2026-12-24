// A rider leaves from every state (issue #1199; docs/design/app-rider-join.md, "Leaving"), in headless
// Chrome, in the Android app's page and the iOS app's: by touch, by keyboard and as a screen reader
// presses, with native code that never answers, and with answers that come after the leave.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { LEAVE_WAIT_MS } from "../../src/rider/leave-guard.ts";
import { buildSite, launchChrome } from "./phone-page.ts";
import { DONE, ENDED, LOST, PLATFORMS, RUNNING, Rider, WELCOME, WELCOME_AWAY } from "./rider-page.ts";

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

const WAYS: Readonly<Record<string, (r: Rider) => Promise<void>>> = {
  touch: (r) => r.key("Leave").tap(),
  Enter: async (r) => {
    await r.tabTo("Leave");
    await r.page.keyboard.press("Enter");
  },
  Space: async (r) => {
    await r.tabTo("Leave");
    await r.page.keyboard.press("Space");
  },
  // VoiceOver and TalkBack press a control without a finger's or a key's events before it.
  "a screen reader": (r) => r.key("Leave").evaluate((k: HTMLElement) => k.click()),
};

/** Brings the page to a "Leave" that leaves at once. */
const STATES: Readonly<Record<string, (r: Rider) => Promise<void>>> = {
  "joining, before the join is answered": (r) => r.join(),
  "joining, the connection never opening": async (r) => {
    await r.join();
    await r.answer();
    await r.run(12_000);
  },
  waiting: async (r) => {
    await r.join();
    await r.answer();
    await r.frame(WELCOME_AWAY);
  },
  "the class, by My numbers": async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    await r.tap("Leave");
    assert.equal(await r.page.locator("h1").textContent(), "Leave the class?");
  },
  "My numbers, the class complete": async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    await r.frame(DONE);
  },
  "Class complete": (r) => r.inClass(RUNNING, DONE),
};
const ANDROID: typeof STATES = {
  "the class, by Android's Back": async (r) => {
    await r.inClass(RUNNING);
    await r.back();
  },
};

/** Step 1 with nothing of the rider, and nothing left that tries, holds or waits. */
async function assertLeft(r: Rider): Promise<void> {
  assert.deepEqual(await r.order(), ["Rider mode", "Join a class", "Type the class code from the room screen.", "rider-code", "[Continue]", "Teaching? Your screen lock opens instructor mode.", "[Switch to instructor mode]"]);
  assert.equal(await r.focused(), "rider-code");
  assert.equal(await r.page.inputValue("#rider-code"), "");
  assert.equal(await r.remembered(), null);
  assert.equal(await r.awake(), 0);
}

for (const [name, platform] of PLATFORMS) {
  for (const [state, bring] of Object.entries(name === "Android" ? { ...STATES, ...ANDROID } : STATES)) {
    test(`${name}: ${state}: "Leave" leaves by touch, keyboard and screen reader, and nothing goes on after it`, async () => {
      for (const [way, press] of Object.entries(WAYS)) {
        const r = await Rider.open(browser, site.dir, platform);
        await bring(r);
        assert.notEqual(await r.remembered(), null, "the numbers are kept until then");
        await r.run(LEAVE_WAIT_MS);
        await r.said();
        await press(r);
        await r.settle();
        assert.deepEqual(await r.said(), [], `${way}: nothing but the field is said`);
        await assertLeft(r);
        const calls = await r.calls();
        assert.deepEqual([calls.at(-1), calls.filter((c) => c === "leave").length], ["leave", 1], way);
        await r.run(60_000);
        assert.equal((await r.calls()).length, calls.length, `${way}: no try after a leave`);
        await assertLeft(r);
        await r.close();
      }
    });
  }

  test(`${name}: an answer or an event from before a leave changes nothing, also after joining again`, async () => {
    // Left before the answer: the first join's answer comes while the second waits for its own.
    const a = await Rider.open(browser, site.dir, platform);
    await a.join();
    await a.run(LEAVE_WAIT_MS);
    await a.tap("Leave");
    await a.join("Bo");
    const before = await a.order();
    await a.answer({ result: "joined" }, 0);
    assert.deepEqual([await a.order(), (await a.calls()).filter((c) => c === "open" || c === "receive")], [before, []]);
    await a.answer({ result: "answer", status: 404, body: { error: "cannot_join" } });
    assert.equal(await a.page.locator("h1").textContent(), "Could not join", "its own answer counts");
    await a.close();
    // Left in the class: what the old link still brings comes to nothing, before and after the next join.
    const b = await Rider.open(browser, site.dir, platform);
    await b.inClass(RUNNING);
    await b.tap("My numbers");
    await b.tap("Leave");
    await b.run(LEAVE_WAIT_MS);
    await b.tap("Leave");
    await b.join("Bo");
    await b.answer();
    const waits = await b.page.evaluate(() => (window as unknown as { __waits: unknown[] }).__waits.length);
    const joining = await b.order();
    await b.frame(ENDED, waits - 2);
    assert.deepEqual(await b.order(), joining);
    await b.frame(WELCOME);
    await b.frame(RUNNING);
    assert.match(await b.page.locator(".top").innerText(), /Joined as Bo/);
    await b.close();
    // A connection that was waiting for its next try, and opens late.
    const c = await Rider.open(browser, site.dir, platform);
    await c.join();
    await c.answer();
    await c.closed(LOST);
    await c.run(LEAVE_WAIT_MS);
    await c.tap("Leave");
    await c.event({ kind: "opened" });
    await c.run(60_000);
    assert.deepEqual((await c.calls()).filter((x) => x === "open"), ["open"]);
    await assertLeft(c);
    await c.close();
  });

  test(`${name}: a "Leave" that leaves at once ignores a press in its first 500 ms, and a held key`, async () => {
    const left = async (r: Rider): Promise<boolean> => (await r.calls()).includes("leave");
    for (const [state, bring] of Object.entries(STATES)) {
      const r = await Rider.open(browser, site.dir, platform);
      await bring(r);
      // Time stands still while the page is brought there, but for the connection that never opens.
      const since = state.includes("never opening") ? 0 : LEAVE_WAIT_MS - 1;
      if (since > 0) {
        await r.key("Leave").evaluate((k: HTMLElement) => k.click());
        await r.page.clock.runFor(since);
        await r.key("Leave").tap();
        await r.key("Leave").evaluate((k: HTMLElement) => k.click());
        await r.key("Leave").focus();
        await r.page.keyboard.press("Enter");
        await r.page.keyboard.press("Space");
        await r.settle();
        assert.equal(await left(r), false, state);
      }
      // A key held since before: its repeats never count, however long.
      await r.key("Leave").focus();
      for (const k of ["Enter", "Space"]) {
        await r.page.evaluate(() => {
          (window as unknown as { __eat: (e: Event) => void }).__eat = (e) => { if (!(e as KeyboardEvent).repeat) { e.preventDefault(); e.stopImmediatePropagation(); } };
          addEventListener("keydown", (window as unknown as { __eat: (e: Event) => void }).__eat, { capture: true });
        });
        for (let i = 0; i < 4; i++) await r.page.keyboard.down(k);
        await r.page.evaluate(() => removeEventListener("keydown", (window as unknown as { __eat: (e: Event) => void }).__eat, { capture: true }));
        await r.run(1000);
        await r.page.keyboard.down(k);
        await r.page.keyboard.up(k);
        await r.settle();
        assert.equal(await left(r), false, `${state}, ${k} held`);
      }
      await r.page.keyboard.press("Enter");
      await r.settle();
      assert.equal(await left(r), true, `${state}: then one press works`);
      await r.close();
    }
  });

  test(`${name}: a finger or a key that came down too soon is no press when it goes up later`, async () => {
    for (const [way, down, up] of [
      ["finger", (r: Rider) => r.page.mouse.down(), (r: Rider) => r.page.mouse.up()],
      ["Space", (r: Rider) => r.page.keyboard.down("Space"), (r: Rider) => r.page.keyboard.up("Space")],
    ] as const) {
      for (const [at, leaves] of [[LEAVE_WAIT_MS - 1, false], [LEAVE_WAIT_MS, true]] as const) {
        const r = await Rider.open(browser, site.dir, platform);
        await STATES.waiting!(r);
        const box = (await r.key("Leave").boundingBox())!;
        await r.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await r.key("Leave").focus();
        await r.run(at);
        await down(r);
        await r.run(200);
        await up(r);
        await r.settle();
        assert.equal((await r.calls()).includes("leave"), leaves, `${way} at ${at} ms`);
        await r.close();
      }
    }
  });

  test(`${name}: a finger or Space held on My numbers' "Leave" since before the class completed is no press`, async () => {
    for (const [way, down, up] of [
      ["finger", (r: Rider) => r.page.mouse.down(), (r: Rider) => r.page.mouse.up()],
      ["Space", (r: Rider) => r.page.keyboard.down("Space"), (r: Rider) => r.page.keyboard.up("Space")],
    ] as const) {
      const r = await Rider.open(browser, site.dir, platform);
      await r.inClass(RUNNING);
      await r.tap("My numbers");
      await r.run(LEAVE_WAIT_MS);
      const box = (await r.key("Leave").boundingBox())!;
      await r.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await r.key("Leave").focus();
      await down(r);
      await r.frame(DONE);
      await r.run(1000);
      // What the keyboard repeats while Space is held changes nothing.
      if (way === "Space") for (let i = 0; i < 3; i++) await down(r);
      await up(r);
      await r.settle();
      assert.deepEqual([(await r.calls()).includes("leave"), await r.page.locator("h1").textContent()], [false, "My numbers"], way);
      // The next press is one of its own.
      await down(r);
      await up(r);
      await r.settle();
      await assertLeft(r);
      await r.close();
    }
  });

  test(`${name}: a press that is cancelled leaves nothing behind`, async () => {
    const pointer = (r: Rider, type: string, x: number, y: number, isPrimary = true): Promise<void> =>
      r.page.evaluate(([t, cx, cy, p]) => void document.elementFromPoint(cx, cy)!.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, isPrimary: p, clientX: cx, clientY: cy })), [type, x, y, isPrimary] as const);
    /** A click with no pointer's events before it that still counts one press, as some assistive software sends. */
    const counted = (r: Rider): Promise<void> => r.key("Leave").evaluate((k) => void k.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
    const cases: Readonly<Record<string, (r: Rider, x: number, y: number) => Promise<void>>> = {
      "a finger the system cancels": (r, x, y) => pointer(r, "pointerdown", x, y).then(() => pointer(r, "pointercancel", x, y)),
      "a finger that goes up beside the key": (r, x, y) => pointer(r, "pointerdown", x, y).then(() => pointer(r, "pointerup", x, 40)),
      "Space, its key gone from the page before it goes up": async (r) => {
        await r.key("Leave").focus();
        await r.page.keyboard.down("Space");
        await r.key("Leave").evaluate((k) => {
          const row = k.parentElement!;
          k.remove();
          row.append(k);
        });
        await r.page.keyboard.up("Space");
      },
      "Space, the focus gone before it goes up": async (r) => {
        await r.key("Leave").focus();
        await r.page.keyboard.down("Space");
        await r.page.keyboard.press("Shift+Tab");
        await r.page.keyboard.up("Space");
      },
      "Space, the focus gone and back before it goes up": async (r) => {
        await r.key("Leave").focus();
        await r.page.keyboard.down("Space");
        await r.key("Done").focus();
        await r.key("Leave").focus();
        await r.page.keyboard.up("Space");
      },
    };
    for (const [what, cancelled] of Object.entries(cases)) {
      const r = await Rider.open(browser, site.dir, platform);
      await r.inClass(RUNNING);
      await r.tap("My numbers");
      const box = (await r.key("Leave").boundingBox())!;
      await cancelled(r, box.x + box.width / 2, box.y + box.height / 2);
      await r.settle();
      assert.equal(await r.page.locator("h1").textContent(), "My numbers", what);
      await r.frame(DONE);
      await r.run(LEAVE_WAIT_MS);
      if (what.startsWith("Space")) await WAYS["a screen reader"]!(r);
      else await counted(r);
      await r.settle();
      await assertLeft(r);
      await r.close();
    }
    // Another press while the finger, or Space, is down takes nothing from it: it still came down too soon.
    for (const other of ["finger", "Space"] as const) {
      const r = await Rider.open(browser, site.dir, platform);
      await r.inClass(RUNNING);
      await r.tap("My numbers");
      await r.run(LEAVE_WAIT_MS);
      const box = (await r.key("Leave").boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await r.page.mouse.move(x, y);
      await r.key("Leave").focus();
      await (other === "finger" ? r.page.mouse.down() : r.page.keyboard.down("Space"));
      await r.frame(DONE);
      await r.run(LEAVE_WAIT_MS);
      const elsewhere = r.page.locator("h1");
      await elsewhere.evaluate((h: HTMLElement) => h.click());
      await elsewhere.evaluate((h) => void h.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
      await (other === "finger" ? r.page.mouse.up() : r.page.keyboard.up("Space"));
      await r.settle();
      assert.equal((await r.calls()).includes("leave"), false, other);
      await r.key("Leave").tap();
      await r.settle();
      await assertLeft(r);
      await r.close();
    }
    // A second finger's end is not the first one's.
    const r = await Rider.open(browser, site.dir, platform);
    await STATES.waiting!(r);
    const box = (await r.key("Leave").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await pointer(r, "pointerdown", x, y);
    await r.run(LEAVE_WAIT_MS);
    for (const type of ["pointerdown", "pointercancel", "pointerup"]) await pointer(r, type, x, 40, false);
    await pointer(r, "pointerup", x, y);
    await counted(r);
    await r.settle();
    assert.equal((await r.calls()).includes("leave"), false, "it came down too soon");
    await r.close();
  });

  test(`${name}: a finger beside "Leave", which the browser gives to it, came down when it came down`, async () => {
    for (const state of ["waiting", "My numbers", "Class complete"] as const) {
      for (const side of ["above", "below", "left", "right"] as const) {
        for (const away of [2, 6, 10]) {
          const what = `${state}, ${away} px ${side}`;
          const r = await Rider.open(browser, site.dir, platform);
          const cdp = await r.page.context().newCDPSession(r.page);
          const touch = async (type: "touchStart" | "touchEnd", at: readonly [number, number]): Promise<void> => {
            await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at[0], y: at[1], radiusX: 15, radiusY: 15 }] });
            await r.settle();
          };
          const spot = async (): Promise<readonly [number, number]> => {
            const b = (await r.key("Leave").boundingBox())!;
            const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
            const at = { above: [x, b.y - away], below: [x, b.y + b.height + away], left: [b.x - away, y], right: [b.x + b.width + away, y] } as const;
            assert.equal(await r.page.evaluate(([cx, cy]) => document.elementFromPoint(cx, cy)?.closest("button") ?? null, at[side]), null, `${what}: beside every key`);
            return at[side];
          };
          await r.page.evaluate(() => {
            const w = window as unknown as { __clicks: number };
            w.__clicks = 0;
            addEventListener("click", (e) => (e.target as Element).closest('[data-action="leave"]') && w.__clicks++, { capture: true });
          });
          if (state === "My numbers") {
            await r.inClass(RUNNING);
            await r.tap("My numbers");
            await r.key("Leave").evaluate((k) => k.scrollIntoView({ block: "center" }));
            await r.run(LEAVE_WAIT_MS);
            const at = await spot();
            await touch("touchStart", at);
            await r.frame(DONE);
            await r.run(LEAVE_WAIT_MS + 100);
            await touch("touchEnd", at);
          } else {
            await STATES[state]!(r);
            await r.run(LEAVE_WAIT_MS - 100);
            const at = await spot();
            await touch("touchStart", at);
            await r.run(200);
            await touch("touchEnd", at);
          }
          assert.deepEqual([await r.page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), (await r.calls()).includes("leave")], [1, false], `${what}: too soon`);
          // The next press there is one of its own.
          const at = await spot();
          await touch("touchStart", at);
          await touch("touchEnd", at);
          assert.equal((await r.calls()).includes("leave"), true, `${what}: then one press works`);
          await assertLeft(r);
          await r.close();
        }
      }
    }
  });

  test(`${name}: "Leave" is new again each time it appears, and in My numbers once the class completes`, async () => {
    const r = await Rider.open(browser, site.dir, platform);
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    const h1 = (): Promise<string | null> => r.page.locator("h1").textContent();
    // While the class goes on the sheet's key only asks, so it asks at once.
    await r.tap("Leave");
    assert.equal(await h1(), "Leave the class?");
    await r.run(LEAVE_WAIT_MS);
    await r.tap("Keep riding");
    await r.tap("Leave");
    await r.tap("Leave");
    assert.equal(await h1(), "Leave the class?", "asked again: its key is new");
    await r.tap("Keep riding");
    await r.run(LEAVE_WAIT_MS);
    // The class completes under the thumb.
    await r.frame(DONE);
    await r.tap("Leave");
    assert.equal(await h1(), "My numbers");
    await r.tap("Done");
    await r.tap("Leave");
    assert.equal(await r.page.locator("[role=heading]").textContent(), "Class complete");
    await r.run(LEAVE_WAIT_MS);
    await r.tap("Leave");
    await assertLeft(r);
    await r.close();
  });

  test(`${name}: a held Enter does not go back and forth between My numbers and the question`, async () => {
    const r = await Rider.open(browser, site.dir, platform);
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    await r.tabTo("Leave");
    for (let i = 0; i < 6; i++) await r.page.keyboard.down("Enter");
    await r.page.keyboard.up("Enter");
    assert.equal(await r.focused(), "key Keep riding");
    await r.close();
  });
}

test("an ending that comes over My numbers or the question wins: step 1 with its plate, and no numbers", async () => {
  for (const ask of [false, true]) {
    const r = await Rider.open(browser, site.dir, "web");
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    if (ask) await r.tap("Leave");
    await r.said();
    await r.frame(ENDED);
    await r.run(3_000);
    assert.deepEqual((await r.order()).slice(0, 3), ["Rider mode", "Join a class", "The class has ended"]);
    assert.deepEqual([await r.focused(), await r.said(), await r.remembered(), await r.awake()], ["rider-code", ["status: The class has ended"], null, 0]);
    await r.close();
  }
});

test("a class view is let go of when another page takes its place", async () => {
  const r = await Rider.open(browser, site.dir, "web");
  await r.inClass(RUNNING);
  assert.equal(await r.fontsHeard(), 1);
  await r.tap("My numbers");
  assert.equal(await r.fontsHeard(), 0);
  await r.tap("Done");
  assert.equal(await r.fontsHeard(), 1);
  await r.back();
  assert.equal(await r.fontsHeard(), 0);
  await r.tap("Keep riding");
  await r.frame(WELCOME);
  assert.equal(await r.fontsHeard(), 1);
  await r.frame(ENDED);
  assert.equal(await r.fontsHeard(), 0);
  await r.close();
});
