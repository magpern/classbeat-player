// The browsers' network guard can fail (issue #1332; player/app/test/offline-browser.ts): a name that no
// route answers is refused before anything is sent, and closing fails with it, with the machine's proxy
// in the environment or not. Without the guard the browser would hand the name to that proxy.
import assert from "node:assert/strict";
import { lookup } from "node:dns";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { takeRefusals } from "../../../player/app/test/unit/netguard.ts";
import { launch } from "../lib/browser.ts";
import { launchOffline, openSite } from "../lib/site-fake.ts";

const asked: string[] = [];
// Stands for the machine's way out: it must hear nothing.
const wayOut = createServer((s) => s.on("data", (d) => (asked.push(String(d).split("\r\n")[0]!), s.destroy())));
let proxy = "";
const before_: Record<string, string | undefined> = {};
before(async () => {
  await new Promise<void>((r) => wayOut.listen(0, "127.0.0.1", r));
  proxy = `http://127.0.0.1:${(wayOut.address() as AddressInfo).port}`;
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) {
    before_[name] = process.env[name];
    process.env[name] = proxy;
  }
});
// Closed at the end too, so that a failed case cannot leave a browser holding the process open.
const opened: Browser[] = [];
const started = async (start: () => Promise<Browser>): Promise<Browser> => {
  const browser = await start();
  opened.push(browser);
  return browser;
};
after(async () => {
  for (const browser of opened) await browser.close().catch(() => undefined);
  for (const [name, value] of Object.entries(before_)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  wayOut.close();
});

const failed = (name: string): RegExp => new RegExp(`asked outside the machine: .*${name.replaceAll(".", "\\.")}`);

it("fails the close of a context, and of the browser, with the name a page asked for", async () => {
  const browser = await started(launch);
  const context = await browser.newContext();
  const page = await context.newPage();
  await assert.rejects(page.goto("https://outside.test/a"), /ERR_NAME_NOT_RESOLVED/);
  await assert.rejects(context.close(), failed("outside.test/a"));
  const own = await browser.newPage(); // the browser's own newPage is watched too
  await assert.rejects(own.goto("http://192.0.2.1/b"), /ERR_NAME_NOT_RESOLVED/);
  await assert.rejects(browser.close(), failed("192.0.2.1/b"));
});

it("notes a socket and a popup that leave the machine", async () => {
  const browser = await started(launch);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.evaluate(() => new Promise<void>((r) => (new WebSocket("wss://socket.test/x").onclose = () => r())));
  const popup = context.waitForEvent("requestfailed");
  await page.evaluate(() => void window.open("https://popup.test/"));
  await popup;
  await assert.rejects(context.close(), (e: Error) => failed("socket.test").test(e.message) && e.message.includes("popup.test"));
  await browser.close(); // each name fails once
});

it("sends nothing for the fake site's own name, preconnect and favicon included", async () => {
  const browser = await started(launchOffline);
  const site = await openSite(browser, "/sign-in", { width: 390, height: 844 });
  await site.context.close();
  await browser.close();
  assert.deepEqual(asked, []);
});

it("refuses a name asked by the test process", () => {
  assert.throws(() => lookup("outside.test", () => undefined), /netguard: a name lookup \(outside\.test\)/);
  assert.deepEqual(takeRefusals(), ["a name lookup (outside.test)"]); // made on purpose
});
