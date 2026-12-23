// The rider's sensor sheet as the shared renderer the phone apps use too (issue #1232;
// docs/design/sensors.md; docs/design/app-rider-join.md, "The sensor sheet in the apps"): the words
// are the browser page's unless the caller hands in its own, and a device's key says and does what
// fits the device's state. Drawn alone in headless Chrome from an in-memory bundle, on a source a test
// drives by hand: no site, no network, no sensor.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { WEB_DIR, launch, newPage } from "../lib/browser.ts";
import { IPHONE_UA } from "../lib/sensor-fake.ts";

const ENTRY = `
  import { SensorPanel } from "./src/rider/sensor-panel.ts";
  import { unavailableSource } from "./src/sensors/source.ts";
  const show = (panel) => document.body.replaceChildren(...[panel.sheet()?.build()].filter(Boolean));
  const open = (source, own) => {
    const panel = own ? new SensorPanel(source, () => show(panel), own) : new SensorPanel(source, () => show(panel));
    panel.press();
    return panel;
  };
  globalThis.__unsupported = (own) => void open(unavailableSource(), own);
  globalThis.__asked = [];
  globalThis.__devices = (...events) => {
    let say;
    const ask = (what) => (id) => void globalThis.__asked.push(what + " " + id);
    const source = { ...unavailableSource(), supported: true, reconnect: ask("reconnect"), disconnect: ask("disconnect"), listen: (cb) => ((say = cb), () => {}) };
    const panel = new SensorPanel(source, () => show(panel));
    globalThis.__say = (e) => say(e);
    for (const e of events) say(e);
    panel.press();
  };
`;

interface Globals {
  __unsupported(own?: { head: string; line: string | null }): void;
  __devices(...events: object[]): void;
  __say(e: object): void;
  __asked: string[];
}
const NOTE = "Readings stay on this phone. Nothing is sent, saved or compared.";

let browser: Browser;
let code: string;
before(async () => {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: WEB_DIR, loader: "ts" }, bundle: true, format: "iife", target: "chrome130", write: false, absWorkingDir: WEB_DIR, logLevel: "silent" });
  code = out.outputFiles[0].text;
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function open(userAgent?: string): Promise<Page> {
  const page = userAgent === undefined ? await newPage(browser, { width: 390, height: 844 }) : await (await browser.newContext({ userAgent })).newPage();
  await page.addScriptTag({ content: code });
  return page;
}
/** Each text and key of the page, in its order. */
const texts = (page: Page): Promise<(string | null)[]> => page.locator("h1, p, button").allTextContents();

it("with no words of the caller's: the browser page's, for Android and for an iPhone", async () => {
  for (const [agent, line] of [
    [undefined, "Open this page in Chrome on an Android phone."],
    [IPHONE_UA, "On an iPhone this page gives the targets and the timing. Sensor readings are not available in the current iPhone build."],
  ] as const) {
    const page = await open(agent);
    await page.evaluate(() => (globalThis as unknown as Globals).__unsupported());
    assert.deepEqual(await texts(page), ["This browser cannot connect to a sensor", line, NOTE, "Done"]);
    await page.context().close();
  }
});

it("the caller's own words take the place of all of them, with no second line where it gives none", async () => {
  for (const agent of [undefined, IPHONE_UA]) {
    const page = await open(agent);
    await page.evaluate(() => (globalThis as unknown as Globals).__unsupported({ head: "Its own heading", line: null }));
    assert.deepEqual(await texts(page), ["Its own heading", NOTE, "Done"]);
    await page.evaluate(() => (globalThis as unknown as Globals).__unsupported({ head: "Its own heading", line: "And its line." }));
    assert.deepEqual(await texts(page), ["Its own heading", "And its line.", NOTE, "Done"]);
    await page.context().close();
  }
});

it("a device's row and key keep their ids when the device is lost, and does what fits the state it is pressed in", async () => {
  const page = await open();
  await page.evaluate(() => {
    const g = globalThis as unknown as Globals;
    g.__devices({ type: "connected", id: "a", name: "Strap", gives: ["hr"], at: 0 }, { type: "connected", id: "b", name: "Bike", gives: ["power"], at: 0 });
  });
  const keys = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".dev button")].map((k) => `${k.closest(".dev")!.id} ${k.id} ${k.dataset.action} ${k.textContent}`));
  assert.deepEqual(await keys(), ["rider-device-a rider-sensor-a disconnect_sensor Disconnect", "rider-device-b rider-sensor-b disconnect_sensor Disconnect"]);
  const LOST = "rider-device-b rider-sensor-b reconnect_sensor Reconnect";
  const asked = await page.evaluate(() => {
    const g = globalThis as unknown as Globals;
    // The key as it was first drawn, pressed before and after the loss: a page may keep it.
    const first = document.getElementById("rider-sensor-b") as HTMLElement;
    first.click();
    g.__say({ type: "lost", id: "b" });
    first.click();
    (document.getElementById("rider-sensor-b") as HTMLElement).click();
    (document.getElementById("rider-sensor-a") as HTMLElement).click();
    g.__say({ type: "removed", id: "b" });
    first.click();
    return g.__asked;
  });
  await page.evaluate(() => (globalThis as unknown as Globals).__say({ type: "connected", id: "b", name: "Bike", gives: ["power"], at: 1 }));
  await page.evaluate(() => (globalThis as unknown as Globals).__say({ type: "lost", id: "b" }));
  assert.equal((await keys())[1], LOST);
  assert.deepEqual(asked, ["disconnect b", "reconnect b", "reconnect b", "disconnect a"]);
  await page.context().close();
});
