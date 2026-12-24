// What the rider page tells a screen reader, in the browser (docs/design/rider.md, "What a screen
// reader is told"; issue #1295): the one live region, that each event is heard once and that nothing
// else on the page is a live region. When each of the words is said is the pure rule's table
// (test/unit/rider-spoken.test.ts). On the fake site and live process, a scripted sensor API and
// Playwright's clock.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Browser } from "playwright-core";
import { heard, listen, liveRegions } from "../lib/heard.ts";
import { launchOffline, openRider } from "../lib/rider-fake.ts";
import type { RiderFake, RiderOptions } from "../lib/rider-fake.ts";
import { connect } from "../lib/rider-sensor-stages.ts";
import { IN, RUN, inClass, joinWith } from "../lib/rider-stages.ts";
import { STRAP, drop } from "../lib/sensor-fake.ts";

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser?.close();
});

const open = async (o: Partial<RiderOptions> = IN): Promise<RiderFake> => {
  const f = await openRider(browser, { width: 390, height: 844, clock: true, ...o });
  await listen(f.page);
  return f;
};
const run = (f: RiderFake, ms: number): Promise<void> => f.page.clock.runFor(ms);
/** The class goes on: a state each second, as the computer sends it. */
let seq = RUN.seq as number;
const seconds = async (f: RiderFake, n: number): Promise<void> => {
  for (let k = 0; k < n; k += 1) {
    f.live.send({ ...RUN, seq: ++seq });
    await run(f, 1000);
  }
};
const close = async (f: RiderFake): Promise<void> => {
  assert.deepEqual([f.errors, f.external], [[], []]);
  await f.context.close();
};
/** In the class, with the class view on screen and nothing left to say. */
async function riding(): Promise<RiderFake> {
  const f = await open();
  await inClass(RUN)(f);
  await seconds(f, 6);
  await heard(f.page);
  return f;
}

it("has one region from the start, empty, and no other live region", async () => {
  const f = await open();
  assert.deepEqual(await liveRegions(f.page), ["spoken"]);
  assert.equal(await f.page.locator("#spoken").textContent(), "");
  await inClass(RUN)(f);
  await seconds(f, 3);
  assert.deepEqual(await liveRegions(f.page), ["spoken"]);
  await close(f);
});

it("says once that it is reconnecting, though the page is drawn each second, and again the next time", async () => {
  const f = await riding();
  for (let k = 0; k < 2; k += 1) {
    f.live.refuse = true;
    await f.live.close(1006);
    await run(f, 8000);
    assert.deepEqual(await heard(f.page), ["Reconnecting"]);
    f.live.refuse = false;
    await run(f, 6000);
    await f.live.ready();
    await seconds(f, 6);
    assert.deepEqual(await heard(f.page), []);
  }
  await close(f);
});

it("says once that the instructor is away", async () => {
  const f = await riding();
  f.live.send({ v: 1, type: "host_status", connected: false });
  await run(f, 8000);
  assert.deepEqual(await heard(f.page), ["Waiting for the instructor"]);
  await close(f);
});

it("says only that a sensor was lost and is back, however the readings are drawn", async () => {
  const f = await riding();
  await connect(STRAP)(f);
  await seconds(f, 2);
  assert.deepEqual(await heard(f.page), []);
  await drop(f.page, STRAP.id);
  await seconds(f, 8);
  assert.deepEqual(await heard(f.page), ["Sensor lost"]);
  await f.page.click("[data-action=reconnect_sensor]");
  await seconds(f, 4);
  assert.deepEqual(await heard(f.page), ["Sensor back"]);
  await close(f);
});

it("says a field error once for each press of Join, and a plate once", async () => {
  const f = await open({ answers: [{ status: 429, body: { error: "too_many_requests" } }] });
  const ERROR = "Type a nickname, 1 to 24 characters.";
  for (let k = 0; k < 2; k += 1) {
    await f.page.click("[data-action=join]");
    await run(f, 6000);
    assert.deepEqual(await heard(f.page), [ERROR]);
  }
  await joinWith()(f);
  await run(f, 8000);
  // "Getting you into the class" may be over before a look at the page.
  assert.deepEqual((await heard(f.page)).filter((w) => w !== "Getting you into the class"), ["Too many tries. Wait a minute and try again."]);
  await close(f);
});

it("says the errors of My numbers at each press of Done, though they are the same", async () => {
  const f = await riding();
  await f.page.click("[data-action=my_numbers]");
  await f.page.fill("#rider-ftp", "1");
  for (let k = 0; k < 2; k += 1) {
    await f.page.click("[data-action=done]");
    await seconds(f, 6);
    assert.deepEqual(await heard(f.page), ["FTP is a whole number from 50 to 600."]);
  }
  await close(f);
});

it("says the end once, and nothing of the sensors the page lets go", async () => {
  const f = await riding();
  await connect(STRAP)(f);
  await drop(f.page, STRAP.id);
  await seconds(f, 8);
  await heard(f.page);
  f.live.send({ v: 1, type: "ended", reason: "host_ended" });
  await run(f, 20_000);
  assert.deepEqual(await heard(f.page), ["The class has ended. You can close this page."]);
  await close(f);
});
