// The browser guard and the Node guard name the same addresses as the machine itself (machine-hosts.ts,
// issue #1345). Nothing has to listen: an address the browser may ask fails to connect, or connects, but
// is never unresolved, and closing does not fail.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { MACHINE_HOSTS } from "../machine-hosts.ts";
import { isLoopbackHost } from "../unit/netguard.ts";
import { launchChrome } from "./page.ts";

let browser: Browser;
before(async () => void (browser = await launchChrome()));
after(async () => void (await browser.close().catch(() => undefined)));

/** Whether the browser may ask `host`, at a port nothing listens on (not one a browser refuses by itself). */
async function browserAsks(host: string): Promise<boolean> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const address = `http://${host.includes(":") ? `[${host}]` : host}:65000/`;
  const said = await page.goto(address).then(() => "", (e: Error) => e.message);
  const closed = await context.close().then(() => "", (e: Error) => e.message);
  assert.doesNotMatch(said, /ERR_UNSAFE_PORT/, host);
  assert.equal(closed !== "", said.includes("ERR_NAME_NOT_RESOLVED"), `${host}: ${said} / ${closed}`);
  return closed === "";
}

it("lets both guards ask each address of the machine", async () => {
  assert.ok(MACHINE_HOSTS.includes("::1"));
  for (const host of MACHINE_HOSTS) {
    assert.equal(isLoopbackHost(host), true, host);
    assert.equal(await browserAsks(host), true, host);
  }
});

it("refuses in both guards what only looks like one", async () => {
  for (const host of ["127.0.0.2", "127.example.test", "::2", "localhost.example.test"]) {
    assert.equal(isLoopbackHost(host), false, host);
    assert.equal(await browserAsks(host), false, host);
  }
});
