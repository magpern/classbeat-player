// The sensor sheet with devices, in rider mode's page (issue #1232, AC3; docs/design/app-rider-join.md,
// "Keyboard, screen reader and focus"): a device whose state changes never moves the focus. The app
// connects to no sensor, so its page cannot reach this yet: the page is built as shipped but for the
// source, which is a stand-in the test drives by hand. No Bluetooth, no device, no network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Plugin } from "esbuild";
import type { Browser } from "playwright-core";
import { buildSite, launchChrome } from "./phone-page.ts";
import { DONE, PLATFORMS, RUNNING, Rider } from "./rider-page.ts";

const SOURCE = `
  export const unavailableSource = () => {
    window.__asked = [];
    const ask = (what) => (id) => void window.__asked.push(what + " " + id);
    return { supported: true, failDetail: "", now: () => performance.now(), connect: ask("connect"), reconnect: ask("reconnect"), disconnect: ask("disconnect"),
      disconnectAll: () => {}, listen: (cb) => ((window.__say = cb), () => {}) };
  };
`;
const standIn: Plugin = {
  name: "a sensor source the test drives",
  setup(b) {
    b.onResolve({ filter: /\/sensors\/source\.ts$/ }, (a) => (a.importer.replaceAll("\\", "/").endsWith("/src/rider.ts") ? { path: "source", namespace: "stand-in" } : null));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: SOURCE, loader: "js" }));
  },
};

let browser: Browser;
let site: Awaited<ReturnType<typeof buildSite>>;
before(async () => {
  site = await buildSite(undefined, [standIn]);
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
  site?.remove();
});

const connected = (id: string, name: string, gives: string): object => ({ type: "connected", id, name, gives: [gives], at: 0 });
const STRAP = connected("a", "Strap", "hr");
const BIKE = connected("b", "Bike", "power");
const lost = (id: string): object => ({ type: "lost", id });

async function say(r: Rider, ...events: object[]): Promise<void> {
  await r.page.evaluate((all) => all.forEach((e) => (window as unknown as { __say: (e: object) => void }).__say(e)), events);
  await r.settle();
}
const asked = (r: Rider): Promise<string[]> => r.page.evaluate(() => (window as unknown as { __asked: string[] }).__asked.splice(0));
/** The device whose key has the focus, and that key's words. */
const focusedKey = (r: Rider): Promise<string> => r.page.evaluate(() => `${document.activeElement?.closest(".dev")?.querySelector(".who > span")?.textContent}: ${document.activeElement?.textContent}`);
const rows = (r: Rider): Promise<string[]> => r.page.evaluate(() => [...document.querySelectorAll(".dev")].map((d) => [...d.querySelectorAll("span")].map((s) => s.textContent).join("|")));

for (const [name, platform] of PLATFORMS) {
  const open = async (): Promise<Rider> => {
    const r = await Rider.open(browser, site.dir, platform);
    await r.inClass(RUNNING);
    await say(r, STRAP, BIKE);
    await r.tap("Sensors");
    assert.equal(await r.focused(), "heading Sensors");
    return r;
  };

  test(`${name}: a device's state changes, and the focus stays where it is, on the same control`, async () => {
    const r = await open();
    for (const control of ["heading", "key Bike", "key Strap", "key Done", "key Connect another sensor"]) {
      const at = control === "heading" ? r.page.locator("h1") : /Bike|Strap/.test(control) ? r.page.locator(".dev", { hasText: control.slice(4) }).locator("button") : r.key(control.slice(4));
      const held = await at.elementHandle();
      await held!.evaluate((e: HTMLElement) => e.focus());
      const same = (): Promise<boolean> => held!.evaluate((e) => e === document.activeElement);
      assert.ok(await same());
      await say(r, lost("b"));
      assert.deepEqual([await same(), await rows(r)], [true, ["Strap|Heart rate, connected|Disconnect", "Bike|Power, lost|Reconnect"]], `${control}: lost`);
      await say(r, BIKE);
      assert.deepEqual([await same(), (await rows(r))[1]], [true, "Bike|Power, connected|Disconnect"], `${control}: back`);
    }
    await r.close();
  });

  test(`${name}: a device's key does what it says, by touch, keyboard and screen reader`, async () => {
    const r = await open();
    const bike = r.page.locator(".dev", { hasText: "Bike" }).locator("button");
    const WAYS = [() => bike.tap(), () => bike.focus().then(() => r.page.keyboard.press("Enter")), () => bike.focus().then(() => r.page.keyboard.press("Space")), () => bike.evaluate((k: HTMLElement) => k.click())];
    for (const press of WAYS) {
      await press();
      await say(r, lost("b"));
      await press();
      assert.deepEqual(await asked(r), ["disconnect b", "reconnect b"]);
      await say(r, BIKE);
    }
    await r.close();
  });

  test(`${name}: a row that changes places keeps the focus on its key; one that goes gives it to the heading`, async () => {
    const r = await open();
    await say(r, lost("a"));
    await r.page.locator(".dev", { hasText: "Strap" }).locator("button").focus();
    // Reconnect puts the device last in the line (readings.ts), before it is back and once it is.
    await r.page.keyboard.press("Enter");
    await say(r, { type: "retry", id: "a" });
    assert.deepEqual([await focusedKey(r), (await rows(r)).map((x) => x.split("|")[0])], ["Strap: Reconnect", ["Bike", "Strap"]]);
    await say(r, STRAP);
    assert.equal(await focusedKey(r), "Strap: Disconnect");
    // Another device goes: the focus stays. This one goes, and its key with it.
    await say(r, { type: "removed", id: "b" });
    assert.equal(await focusedKey(r), "Strap: Disconnect");
    await asked(r);
    await r.page.keyboard.press("Enter");
    assert.deepEqual(await asked(r), ["disconnect a"], "the key that stayed is still its own device's");
    await say(r, BIKE, { type: "removed", id: "a" });
    assert.deepEqual([await r.focused(), await rows(r)], ["heading Sensors", ["Bike|Power, connected|Disconnect"]]);
    await r.frame({ ...DONE, seq: 14 });
    assert.equal(await r.focused(), "heading Class complete");
    await r.close();
  });
}
