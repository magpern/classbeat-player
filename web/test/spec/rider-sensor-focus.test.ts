// A sensor that is lost, comes back, changes place or is removed while the rider page is used by
// keyboard and by touch (issue #1251; docs/design/sensors.md): the focus stays on the control that had
// it, and a press does what the key said when it began, or nothing. On the fake site with a scripted
// sensor API, the clock paused.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { CLICK_WITHIN_MS } from "../../src/rider/press-guard.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake } from "../lib/rider-fake.ts";
import { another, connect, press, rules, tick } from "../lib/rider-sensor-stages.ts";
import { IN, RUN, inClass, then } from "../lib/rider-stages.ts";
import type { Stage } from "../lib/rider-stages.ts";
import { BIKE, STRAP, drop } from "../lib/sensor-fake.ts";

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser?.close();
});

async function run(...stages: Stage[]): Promise<void> {
  const f = await openRider(browser, { width: 390, height: 844, clock: true, ...IN });
  await then(inClass(RUN), ...stages, rules([]))(f);
  assert.deepEqual([f.errors, f.external], [[], []]);
  await f.context.close();
}

/** What has the focus: its id or action, and its words. */
const focus = (f: RiderFake): Promise<string> =>
  f.page.evaluate(() => {
    const a = document.activeElement as HTMLElement;
    return a === document.body ? "nothing" : a.matches("main") ? "the view" : `${a.id || a.dataset.action || a.tagName}: ${a.textContent}`;
  });
const focused = (want: string, when: string): Stage => async (f) => assert.equal(await focus(f), want, when);
const key = (k: string): Stage => async (f) => void (await f.page.keyboard.press(k));
/** Tab until the control named by `selector` has the focus. */
const tabTo = (selector: string): Stage => async (f) => {
  for (let i = 0; i < 12; i++) {
    if (await f.page.evaluate((s) => document.activeElement?.matches(s), selector)) return;
    await f.page.keyboard.press("Tab");
  }
  assert.fail(`Tab does not reach ${selector}`);
};
const lose = (id: string): Stage => then((f) => drop(f.page, id), tick());
const names = (want: readonly string[]): Stage => async (f) => assert.deepEqual(await f.page.locator(".dev .who > :first-child").allTextContents(), want);
const asked = async (f: RiderFake, what: string): Promise<number> => (await f.traps()).filter((t) => t.kind === "sensor" && t.detail === what).length;
/** How often the page asked for `what` in all. */
const count = (what: string, want: number, when: string): Stage => async (f) => assert.equal(await asked(f, what), want, when);

const SHEET = then(connect(STRAP), another(BIKE), press("sensors"));
const STRAP_KEY = "#rider-sensor-strap";

it("the sheet: the focus stays on a sensor's key when it is lost, changes place and comes back", () =>
  run(
    SHEET,
    names([STRAP.name, BIKE.name]),
    tabTo(STRAP_KEY),
    lose(STRAP.id),
    focused("rider-sensor-strap: Reconnect", "lost"),
    key("Enter"),
    tick(),
    names([BIKE.name, STRAP.name]),
    focused("rider-sensor-strap: Disconnect", "moved to the end, and back"),
    key("Shift+Tab"),
    focused("rider-sensor-bike: Disconnect", "the key before it"),
  ));

it("the sheet: the focus stays on another control when a sensor is lost, comes back and changes place", async () => {
  for (const [on, words] of [["#rider-sensor-bike", "rider-sensor-bike: Disconnect"], ["[data-action=sensors_add]", "sensors_add: Connect another sensor"], ["[data-action=done]", "done: Done"]]) {
    await run(
      SHEET,
      tabTo(on),
      lose(STRAP.id),
      focused(words, "one lost"),
      read(STRAP_KEY),
      tick(),
      names([BIKE.name, STRAP.name]),
      focused(words, "one back, at the end"),
    );
  }
});

it("the sheet: a sensor removed gives the focus to the heading, the last one to the class view, without a ring", () => {
  const ring = async (f: RiderFake): Promise<void> => assert.equal(await f.page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle), "none");
  return run(
    SHEET,
    tabTo(STRAP_KEY),
    key("Enter"),
    tick(),
    names([BIKE.name]),
    focused("H1: Sensors", "one of two removed"),
    ring,
    tabTo("#rider-sensor-bike"),
    key("Enter"),
    tick(),
    focused("the view", "the last one removed"),
    ring,
    key("Tab"),
    focused("my_numbers: My numbers", "the next key"),
  );
});

/** A screen reader's press, which leaves the focus where it is. */
const read = (selector: string): Stage => (f) => f.page.locator(selector).evaluate((k: HTMLElement) => k.click());

it("the last sensor removed by a screen reader's press gives the focus to the class view, from anywhere in the sheet", async () => {
  await run(SHEET, tabTo(STRAP_KEY), read(STRAP_KEY), tick(), focused("H1: Sensors", "one of two"), read("#rider-sensor-bike"), tick(), focused("the view", "from the heading"));
  for (const on of ["[data-action=done]", "[data-action=sensors_add]"]) await run(connect(STRAP), press("sensors"), tabTo(on), read(STRAP_KEY), tick(), focused("the view", on));
  // With the focus on nothing there is none to move.
  await run(connect(STRAP), press("sensors"), read(STRAP_KEY), tick(), focused("nothing", "no focus before"));
});

it("the class view: the focus stays on either key when the sensors key changes its words", async () => {
  await run(
    tabTo("[data-action=my_numbers]"),
    connect(STRAP),
    tabTo("[data-action=my_numbers]"),
    lose(STRAP.id),
    focused("my_numbers: My numbers", "the sensor is lost"),
    key("Tab"),
    focused("reconnect_sensor: Reconnect", "the next key"),
    key("Enter"),
    tick(),
    focused("sensors: Sensors", "and it is back"),
    lose(STRAP.id),
    focused("reconnect_sensor: Reconnect", "lost again"),
  );
});

/** Enter goes down, repeats three times while time passes, and goes up. */
const heldEnter: Stage = async (f) => {
  for (let i = 0; i < 4; i++) {
    await f.page.keyboard.down("Enter");
    await tick()(f);
  }
  await f.page.keyboard.up("Enter");
};

it("a held Enter presses once: its repeats do not press the key's new words", () =>
  run(
    connect(STRAP),
    tabTo("[data-action=sensors]"),
    lose(STRAP.id),
    heldEnter,
    count("connect strap", 2, "one connect, one reconnect"),
    focused("sensors: Sensors", "the sheet is not opened"),
    press("sensors"),
    lose(STRAP.id),
    tabTo(STRAP_KEY),
    heldEnter,
    count("connect strap", 3, "one more reconnect"),
    count("disconnect strap", 0, "and no disconnect"),
  ));

/** Down on the middle of `selector`, then `between`, then up: by a finger, the mouse, or Space on the key. */
const pressAcross = (how: "finger" | "mouse" | "space", selector: string, between: Stage): Stage => async (f) => {
  const box = (await f.page.locator(selector).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await f.context.newCDPSession(f.page);
  if (how === "finger") await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  else if (how === "mouse") {
    await f.page.mouse.move(x, y);
    await f.page.mouse.down();
  } else {
    await tabTo(selector)(f);
    await f.page.keyboard.down("Space");
  }
  await between(f);
  // Space that is held repeats, now with the key's new words.
  if (how === "space") await f.page.keyboard.down("Space");
  if (how === "finger") {
    // Chrome sends a finger's click after the touch has ended, wherever it lands: wait for it.
    await f.page.evaluate(() => addEventListener("click", () => document.documentElement.setAttribute("data-clicked", ""), { capture: true, once: true }));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await f.page.waitForFunction(() => document.documentElement.hasAttribute("data-clicked"), null, { polling: 50, timeout: 10_000 });
    await f.page.evaluate(() => document.documentElement.removeAttribute("data-clicked"));
  } else if (how === "mouse") await f.page.mouse.up();
  else await f.page.keyboard.up("Space");
  await tick()(f);
};
const HOWS = ["finger", "mouse", "space"] as const;

it("a press that began on Disconnect is not a Reconnect, and the next press is one", async () => {
  for (const how of HOWS) {
    await run(
      SHEET,
      pressAcross(how, STRAP_KEY, lose(STRAP.id)),
      count("connect strap", 1, `${how}: no reconnect`),
      count("disconnect strap", 0, `${how}: no disconnect`),
      pressAcross(how, STRAP_KEY, tick()),
      count("connect strap", 2, `${how}: the next press`),
    );
  }
});

it("a press that began on Reconnect is not a Disconnect, nor a press of the key that took its place", async () => {
  for (const how of HOWS) {
    await run(
      SHEET,
      lose(STRAP.id),
      pressAcross(how, STRAP_KEY, then(read(STRAP_KEY), tick(), names([BIKE.name, STRAP.name]))),
      count("disconnect strap", 0, `${how}: the strap stays`),
      count("disconnect bike", 0, `${how}: the bike stays`),
      names([BIKE.name, STRAP.name]),
    );
  }
});

it("a press that began on the class view's Sensors is not a Reconnect", async () => {
  for (const how of HOWS) {
    await run(
      connect(STRAP),
      pressAcross(how, "[data-action=sensors]", lose(STRAP.id)),
      count("connect strap", 1, `${how}: no reconnect`),
      pressAcross(how, "[data-action=reconnect_sensor]", tick()),
      count("connect strap", 2, `${how}: the next press`),
    );
  }
});

it("a press that began on one sensor's Disconnect is not the other's, which took its place", async () => {
  for (const how of ["finger", "mouse"] as const) {
    await run(SHEET, pressAcross(how, STRAP_KEY, then(read(STRAP_KEY), tick(), names([BIKE.name]))), count("disconnect strap", 1, how), count("disconnect bike", 0, how), names([BIKE.name]));
  }
});

it("Enter while Space is down on a key that says something new is a press of its own", () =>
  run(SHEET, tabTo(STRAP_KEY), (f) => f.page.keyboard.down("Space"), lose(STRAP.id), key("Enter"), tick(), count("connect strap", 2, "a reconnect")));

interface Made {
  readonly detail?: number;
  readonly pointerId?: number;
  /** The event's own time, in ms. */
  readonly at?: number;
  /** A click that does not say whose it is, as older browsers send. */
  readonly plain?: boolean;
}
/** An event as a browser or a screen reader makes it, on what `selector` finds. */
const made = (selector: string, type: string, o: Made = {}): Stage => async (f) =>
  f.page.locator(selector).evaluate(
    (e, [t, i]) => {
      const init = { bubbles: true, cancelable: true, ...i };
      const ev = i.plain ? new MouseEvent(t, init) : new PointerEvent(t, init);
      if (i.at !== undefined) Object.defineProperty(ev, "timeStamp", { value: i.at });
      e.dispatchEvent(ev);
    },
    [type, o] as const,
  );

it("a press that was given up leaves nothing behind: the next one, with no down of its own, presses", async () => {
  const PRESS = made(STRAP_KEY, "click", { detail: 1 });
  const UP_ONLY = then(made(STRAP_KEY, "pointerdown", { pointerId: 5, at: 1000 }), made(STRAP_KEY, "pointerup", { pointerId: 5, at: 1000 }), lose(STRAP.id));
  const cases: readonly (readonly [string, Stage, Stage, 0 | 1])[] = [
    ["a cancelled finger", then(made(STRAP_KEY, "pointerdown"), made(STRAP_KEY, "pointercancel"), lose(STRAP.id)), PRESS, 1],
    ["a second finger", then(made(STRAP_KEY, "pointerdown"), lose(STRAP.id), made(STRAP_KEY, "pointerdown", { pointerId: 7 })), PRESS, 0],
    ["a finger with no click, and a click that can be its", UP_ONLY, made(STRAP_KEY, "click", { detail: 1, plain: true, at: 1000 + CLICK_WITHIN_MS - 1 }), 0],
    ["a finger with no click, and a later click", UP_ONLY, made(STRAP_KEY, "click", { detail: 1, plain: true, at: 1000 + CLICK_WITHIN_MS }), 1],
    ["a finger beside the key, which says the same", then(lose(STRAP.id), made("h1", "pointerdown")), PRESS, 1],
    ["a finger beside the key, which says something new", then(made("h1", "pointerdown"), lose(STRAP.id)), PRESS, 0],
    [
      "Space, and the focus goes elsewhere",
      then(tabTo(STRAP_KEY), (f) => f.page.keyboard.down("Space"), (f) => f.page.locator("[data-action=done]").focus(), lose(STRAP.id), (f) => f.page.keyboard.up("Space")),
      made(STRAP_KEY, "click"),
      1,
    ],
  ];
  // The space key comes up on "Done" in the last case: it began on another key, so the sheet stays open.
  for (const [what, before, press_, more] of cases) await run(SHEET, before, press_, tick(), count("connect strap", 1 + more, what));
});

const BIKE_KEY = "#rider-sensor-bike";
/** The strap is lost at the moment the second finger goes up, before the click of either. */
const loseAtSecondUp: Stage = async (f) =>
  f.page.evaluate((id) => {
    let ups = 0;
    const g = globalThis as unknown as { __sensors: { drop(id: string): void } };
    addEventListener("pointerup", () => ++ups === 2 && g.__sensors.drop(id));
  }, STRAP.id);

/** Two quick taps with real touches while the page is blocked: it waits for an answer that comes only once both are sent. */
const tapsOnBlockedPage = (...selectors: readonly string[]): Stage => async (f) => {
  const spots: { x: number; y: number }[] = [];
  for (const s of selectors) {
    const b = (await f.page.locator(s).boundingBox())!;
    spots.push({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  }
  await f.page.evaluate(() => {
    let n = 0;
    addEventListener("click", () => document.documentElement.setAttribute("data-clicks", String(++n)), { capture: true });
  });
  let release = (): void => undefined;
  const sent = new Promise<void>((r) => (release = r));
  let begun = (): void => undefined;
  const blocked = new Promise<void>((r) => (begun = r));
  await f.page.route("**/api/live/join", async (route) => {
    begun();
    await sent;
    await route.fulfill({ status: 200, body: "" });
  });
  const wait = f.page.evaluate(() => {
    const x = new XMLHttpRequest();
    x.open("GET", "/api/live/join", false);
    x.send();
  });
  await blocked;
  const cdp = await f.context.newCDPSession(f.page);
  const touches = spots.flatMap((at) => [
    cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }),
    cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
  ]);
  // The browser answers this after it has taken the touches, which the page answers only when it is free.
  await cdp.send("Target.getTargetInfo");
  release();
  await Promise.all([wait, ...touches]);
  await f.page.waitForFunction((n) => document.documentElement.getAttribute("data-clicks") === n, String(selectors.length), { polling: 50, timeout: 10_000 });
  await tick()(f);
};

/** The same order of events, made by hand: both clicks after both fingers. `plain`: the clicks do not say whose they are. */
const tapsInThatOrder = (plain: boolean): Stage =>
  then(
    ...[BIKE_KEY, STRAP_KEY].flatMap((k, i) => ["pointerdown", "pointerup"].map((t) => made(k, t, { pointerId: 5 + i, at: 1000 + i }))),
    ...[BIKE_KEY, STRAP_KEY].map((k, i) => made(k, "click", { detail: 1, pointerId: 5 + i, plain, at: 1001 + i })),
    tick(),
  );
/** The bike's key, then the strap's, which stays in its place when the row under it goes. */
const TWO_TAPS: readonly (readonly [string, Stage])[] = [
  ["a blocked page", tapsOnBlockedPage(BIKE_KEY, STRAP_KEY)],
  ["by hand", tapsInThatOrder(false)],
  ["by hand, plain clicks", tapsInThatOrder(true)],
];

it("two quick taps on a page that is slow for a moment are two presses", async () => {
  for (const [what, taps] of TWO_TAPS) await run(SHEET, taps, count("disconnect strap", 1, what), count("disconnect bike", 1, what));
});

it("of two quick taps, the one whose key says something new when its click comes does nothing", async () => {
  for (const [what, taps] of TWO_TAPS) {
    await run(
      SHEET,
      loseAtSecondUp,
      taps,
      count("disconnect bike", 1, what),
      count("connect strap", 1, `${what}: no reconnect`),
      names([STRAP.name]),
      pressAcross("finger", STRAP_KEY, tick()),
      count("connect strap", 2, `${what}: the next press`),
    );
  }
});

it("the switch in My numbers takes no press that began on another key", async () => {
  const is = (want: string): Stage => async (f) => assert.equal(await f.page.getAttribute("[data-action=remember]", "aria-checked"), want);
  await run(press("my_numbers"), made("[data-action=done]", "pointerdown", { pointerId: 5 }), made("[data-action=remember]", "click", { detail: 1, pointerId: 5 }), is("false"), press("remember"), is("true"));
});
