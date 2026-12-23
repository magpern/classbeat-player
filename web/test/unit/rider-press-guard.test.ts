// The press guard in a browser whose click names no pointer (issue #1264): made events with times of
// their own, on a stand-in for the page. No browser, no waiting.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { CLICK_WITHIN_MS, PressGuard } from "../../src/rider/press-guard.ts";

/** As much of a button as the guard reads. */
class Key {
  readonly dataset = { action: "sensor" };
  readonly id: string;
  textContent: string;
  constructor(id: string, words = "Disconnect") {
    this.id = id;
    this.textContent = words;
  }
  closest(): this {
    return this;
  }
}

const had = Object.getOwnPropertyDescriptor(globalThis, "Element");
before(() => Object.defineProperty(globalThis, "Element", { value: Key, configurable: true }));
after(() => {
  if (had) Object.defineProperty(globalThis, "Element", had);
  else Reflect.deleteProperty(globalThis, "Element");
});

function page(...keys: Key[]) {
  const heard = new Map<string, (e: object) => void>();
  const root = { addEventListener: (type: string, hear: (e: object) => void) => void heard.set(type, hear), querySelectorAll: () => keys };
  const guard = new PressGuard(root as unknown as Document);
  const send = (type: string, target: Key | null, timeStamp: number, more: object = {}): boolean => {
    let pressed = true;
    heard.get(type)!({ target, timeStamp, detail: 1, preventDefault: () => (pressed = false), ...more });
    return pressed;
  };
  return {
    down: (k: Key | null, at: number, pointerId: number) => void send("pointerdown", k, at, { pointerId }),
    up: (k: Key | null, at: number, pointerId: number) => void send("pointerup", k, at, { pointerId }),
    /** Whether the click presses. It names its pointer only if one is given. */
    click: (k: Key | null, at: number, pointerId?: number) => send("click", k, at, pointerId === undefined ? {} : { pointerId }),
    kept: () => guard["pointers"].size,
  };
}

/** A tap that gives no click: down and up. */
const tap = (p: ReturnType<typeof page>, k: Key | null, at: number, pointerId: number): void => {
  p.down(k, at, pointerId);
  p.up(k, at, pointerId);
};

it("finished touches that can have no click any more are dropped", () => {
  const key = new Key("strap");
  const p = page(key);
  for (let i = 0; i < 20; i++) {
    tap(p, key, i * CLICK_WITHIN_MS, 10 + i);
    assert.equal(p.click(key, i * CLICK_WITHIN_MS), true);
  }
  assert.equal(p.kept(), 0, "each click takes its touch");
  for (let i = 0; i < 20; i++) tap(p, key, 20_000 + i, 40 + i);
  tap(p, key, 30_000, 90);
  p.click(key, 30_000);
  assert.equal(p.kept(), 0, "touches with no click go with a later one");
});

it("a touch that may still have its click is kept, however late the page hears of the next", () => {
  const [strap, bike] = [new Key("strap"), new Key("bike")];
  const p = page(strap, bike);
  tap(p, strap, 0, 1);
  tap(p, bike, 2 * CLICK_WITHIN_MS, 2);
  strap.textContent = "Reconnect";
  assert.equal(p.click(strap, 0), false, "the first is still known by its own touch");
  assert.equal(p.click(bike, 2 * CLICK_WITHIN_MS), true);
});

it("a click still queued when the next tap comes presses its key, on a page that is slow", () => {
  const [strap, bike] = [new Key("strap"), new Key("bike")];
  const p = page(strap, bike);
  tap(p, strap, 1000, 1);
  tap(p, bike, 1000 + 2 * CLICK_WITHIN_MS, 2);
  // The mouse's one id, used again.
  tap(p, strap, 1000 + 4 * CLICK_WITHIN_MS, 2);
  assert.equal(p.kept(), 3, "no press goes before a click comes");
  assert.equal(p.click(strap, 1000), true);
  assert.equal(p.click(bike, 1000 + 2 * CLICK_WITHIN_MS), true);
  assert.equal(p.click(strap, 1000 + 4 * CLICK_WITHIN_MS), true);
  assert.equal(p.kept(), 0);
});

for (const [who, ids] of [["two fingers", [5, 6]], ["the mouse, which has one id", [1, 1]]] as const) {
  it(`two quick taps on one key are matched with their clicks in order: ${who}`, () => {
    const key = new Key("strap");
    const p = page(key);
    tap(p, key, 1000, ids[0]);
    key.textContent = "Reconnect";
    tap(p, key, 1100, ids[1]);
    assert.equal(p.click(key, 1000), false, "the first began on Disconnect");
    assert.equal(p.click(key, 1100), true, "the second on Reconnect");
    assert.equal(p.kept(), 0);
  });
}

it("a touch on another key that gave no click does not stop the next press", () => {
  const [strap, bike] = [new Key("strap"), new Key("bike", "Reconnect")];
  const p = page(strap, bike);
  tap(p, strap, 1000, 5);
  tap(p, bike, 1100, 6);
  assert.equal(p.click(bike, 1100), true);
});

it("a press on a key that took another's place, or on one that changed under it, does nothing", () => {
  const [strap, bike] = [new Key("strap"), new Key("bike", "Reconnect")];
  const p = page(strap, bike);
  tap(p, strap, 1000, 5);
  assert.equal(p.click(bike, 1000), false, "another key under the finger");
  p.down(strap, 2000, 6);
  strap.textContent = "Reconnect now";
  p.up(strap, 2100, 6);
  assert.equal(p.click(strap, 2100), false);
  tap(p, strap, 2200, 7);
  assert.equal(p.click(strap, 2200), true, "the next press");
});

it("a click that names its pointer is compared with that press alone", () => {
  const [strap, bike] = [new Key("strap"), new Key("bike", "Reconnect")];
  const p = page(strap, bike);
  tap(p, strap, 1000, 5);
  tap(p, bike, 1100, 6);
  assert.equal(p.click(strap, 1100, 6), false);
  tap(p, strap, 2000, 7);
  tap(p, bike, 2100, 8);
  assert.equal(p.click(strap, 2000, 7), true);
  assert.equal(p.click(bike, 2100, 8), true);
  assert.equal(p.kept(), 0);
});
