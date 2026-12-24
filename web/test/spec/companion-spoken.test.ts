// What the companion page tells a screen reader (docs/design/companion.md, "What a screen reader is
// told"; issues #1286 and #1291): the one live region, the wiring to it, and that nothing else on
// the page is one. When each of the words is said is the pure rule's table
// (test/unit/companion-spoken.test.ts). On the fake live process and Playwright's clock.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { CONNECTING, DROPPED_TITLE, ENDED_TITLE, FULL_TITLE, NO_ANSWER, REFUSAL_WORDS } from "../../src/companion/core/words.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import type { Fake, OpenOptions } from "../lib/companion-fake.ts";
import { SECRET43, examples } from "../lib/live-examples.ts";

const TOKEN = `cbp_ctl_${SECRET43}`;
const recorded = (name: string): Record<string, unknown> => examples("companion-state", "valid").find((e) => e.name.endsWith(`/${name}.json`))?.value as Record<string, unknown>;
const FOLLOWING = recorded("following-locked");
const MANUAL: Record<string, unknown> = { ...FOLLOWING, link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] };

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

/** Records, from here on, each text written in the live region (not its emptying), and any other live region. */
const listen = (f: Fake): Promise<void> =>
  f.page.evaluate(() => {
    const heard: string[] = [];
    (globalThis as unknown as { __heard: string[] }).__heard = heard;
    const region = document.getElementById("spoken")!;
    new MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
    new MutationObserver(() => {
      for (const e of document.querySelectorAll("[role=status], [role=alert], [aria-live]")) if (e !== region) heard.push(`another live region: ${e.textContent ?? ""}`);
      if (!region.isConnected) heard.push("the region left the document");
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
const heard = (f: Fake): Promise<string[]> => f.page.evaluate(() => (globalThis as unknown as { __heard: string[] }).__heard.splice(0));
const region = (f: Fake): Promise<string> => f.page.evaluate(() => document.getElementById("spoken")!.textContent ?? "");
const liveRegions = (f: Fake): Promise<string[]> =>
  f.page.evaluate(() => Array.from(document.querySelectorAll("[role=status], [role=alert], [aria-live]"), (e) => e.id || e.className));

async function connected(state: Record<string, unknown>, o: Partial<OpenOptions> = {}): Promise<Fake> {
  const f = await openCompanion(browser, { width: 390, height: 844, stored: TOKEN, clock: true, ...o });
  await f.page.clock.runFor(100);
  f.live.send(state);
  await f.page.waitForSelector(".run .count");
  // "Connecting" was said on the way, and has its time.
  last = state;
  await read(f);
  return f;
}
let seq = MANUAL.seq as number;
let last: Record<string, unknown> = MANUAL;
let beat = 0;
/** Sends a state and waits until `shows` is on the page. */
const then = async (f: Fake, change: Record<string, unknown>, shows: string): Promise<void> => {
  last = { ...MANUAL, ...change };
  f.live.send({ ...last, seq: ++seq });
  await f.page.waitForSelector(shows);
};
/**
 * Time for what is in the region to be read, so the next words are written at once: 4 s with the
 * same state coming each second, as the computer sends it.
 */
const read = async (f: Fake): Promise<void> => {
  for (let k = 0; k < 4; k += 1) {
    const cue = `Beat ${++beat}`;
    f.live.send({ ...last, seq: ++seq, now: { ...(last.now as object), cue } });
    await f.page.waitForSelector(`.cue >> text=${cue}`);
    await f.page.clock.runFor(1050);
  }
};
const commands = (f: Fake): { id: string }[] => f.live.sent.map((t) => JSON.parse(t) as { type: string; id: string }).filter((m) => m.type === "command");
/** Presses a key and answers its command. */
const answer = async (f: Fake, key: string, result: "applied" | "refused" = "applied"): Promise<void> => {
  const sent = commands(f).length;
  await f.page.click(key);
  await f.page.waitForSelector(`${key}[aria-busy]`);
  f.live.send({ v: 1, type: "ack", id: commands(f)[sent].id, result, reason: result === "refused" ? "would_stop_following" : null });
  await f.page.waitForSelector(`${key}:not([aria-busy])`);
};
const BACK = "[data-action=nudge][data-delta='-5000']";
const BACKED = "Back 5\u00a0s";
const PHONE_LOST = "Not connected. The class goes on on the computer. Trying again…";
const HOST_LOST = "Computer not connected. The class goes on on the computer.";

describe("companion spoken: the one region", () => {
  it("is in the document from the start, empty, unseen, and the only live region", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844 });
    await f.page.waitForSelector("#class-code");
    assert.deepEqual(await liveRegions(f), ["spoken"]);
    assert.equal(await region(f), "");
    const box = await f.page.locator("#spoken").boundingBox();
    assert.deepEqual([box?.width, box?.height], [1, 1]);
    assert.equal(await f.page.locator("#spoken").evaluate((e) => getComputedStyle(e).clipPath), "inset(50%)");
    await f.context.close();
  });

  it("says nothing for the state the page opens on; then the class's changes, last complete", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844, stored: TOKEN, clock: true });
    await f.page.clock.runFor(100);
    await listen(f);
    await then(f, { status: "paused" }, ".pill >> text=Paused");
    assert.deepEqual(await heard(f), []);
    await read(f);
    await then(f, {}, "[data-action=pause]");
    assert.deepEqual(await heard(f), ["Resumed"]);
    await read(f);
    await then(f, { status: "holding" }, "text=Until the next song");
    assert.deepEqual(await heard(f), ["Holding until the next song"]);
    await f.page.clock.runFor(3500);
    await f.page.waitForSelector(".cl .lbl >> text=Not live");
    assert.deepEqual(await heard(f), ["Not live. Times are estimates."]);
    await then(f, {}, "[data-action=pause]");
    await f.page.clock.runFor(2800);
    assert.deepEqual(await heard(f), ["Live again"]);
    await read(f);
    await then(f, { status: "ended", allowed: [] }, ".gel >> text=Class complete");
    await f.page.clock.runFor(3500);
    assert.deepEqual(await heard(f), ["Class complete"]);
    assert.deepEqual(await liveRegions(f), ["spoken"]);
    await f.context.close();
  });

  it("a press is heard once: Pause as the state shows it, a nudge by its note, again for another", async () => {
    const f = await connected(MANUAL);
    await listen(f);
    await answer(f, "[data-action=pause]");
    await then(f, { status: "paused" }, ".pill >> text=Paused");
    await f.page.clock.runFor(1100);
    assert.deepEqual(await heard(f), ["Paused"]);
    await read(f);
    await then(f, {}, BACK);
    assert.deepEqual(await heard(f), ["Resumed"], "not by this phone");
    await read(f);
    await answer(f, BACK);
    await then(f, { status: "holding" }, "text=Until the next song");
    assert.equal(await f.page.locator(".top .note").count(), 1);
    assert.deepEqual(await heard(f), [BACKED], "Holding waits for the note's time");
    await read(f);
    assert.deepEqual(await heard(f), ["Holding until the next song"], "and the note is not said again");
    await read(f);
    await answer(f, BACK);
    await f.page.clock.runFor(1500);
    await answer(f, BACK);
    assert.deepEqual(await heard(f), [BACKED, `${BACKED}\u00a0`], "the same words for a second press are a change of the text");
    await f.context.close();
  });

  it("words stay for their time: a warning is not overwritten by the pause of the same state", async () => {
    const f = await connected(FOLLOWING);
    await listen(f);
    const link = { mode: "following", state: "paused", canUndo: false, announcement: { kind: "following_stopped", seconds: null } };
    await then(f, { ...FOLLOWING, status: "paused", link, allowed: ["resume"] }, ".notice");
    const [warning] = await heard(f);
    assert.match(warning, /^Following stopped/);
    await f.page.clock.runFor(1000);
    assert.equal(await region(f), warning);
    await read(f);
    assert.deepEqual(await heard(f), ["Paused"]);
    await f.context.close();
  });

  it("after a skip the interval the class went to is named, never the one it left", async () => {
    const f = await connected(MANUAL);
    await listen(f);
    const box = (await f.page.locator("[data-action=skip]").boundingBox())!;
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.clock.runFor(900);
    await f.page.mouse.up();
    f.live.send({ v: 1, type: "ack", id: commands(f)[0].id, result: "applied", reason: null });
    await f.page.waitForSelector(".top .note");
    assert.deepEqual(await heard(f), []);
    await then(f, { now: { ...(MANUAL.now as object), zone: { number: 5, name: "Sprint" } } }, ".gel >> text=Sprint");
    assert.deepEqual(await heard(f), ["Next interval: 5 Sprint"]);
    await f.context.close();
  });

  it("a failed command is said once while the keys are drawn again; again when it fails again", async () => {
    const f = await connected(MANUAL);
    await listen(f);
    await answer(f, "[data-action=pause]", "refused");
    const words = REFUSAL_WORDS.would_stop_following;
    assert.deepEqual(await heard(f), [words]);
    await f.page.click(BACK);
    await f.page.waitForSelector(`${BACK}[aria-busy]`);
    await f.page.clock.runFor(2500);
    await then(f, { allowed: ["pause", "skip"] }, `${BACK}[aria-disabled]`);
    assert.deepEqual(await heard(f), [], "the keys drawn again");
    await answer(f, "[data-action=pause]", "refused");
    // The nudge pressed before it has no answer yet: results are said in the order of the presses.
    await f.page.clock.runFor(5000);
    assert.deepEqual(await heard(f), [NO_ANSWER, words], "the nudge's missing answer, then refused again");
    await f.context.close();
  });

  it("a second refusal with the same words leaves a held Resume alone (issue #1291)", async () => {
    const paused = { ...MANUAL, status: "paused", allowed: ["resume", "skip", "nudge"] };
    const f = await connected(paused);
    await f.page.click(BACK);
    await f.page.click("[data-action=nudge][data-delta='5000']");
    const [first, second] = commands(f);
    f.live.send({ v: 1, type: "ack", id: first.id, result: "refused", reason: "stale" });
    await f.page.waitForSelector(".notice");
    // A later state ends "Sending…" on the second key, so its refusal changes nothing that is shown.
    f.live.send({ ...paused, seq: ++seq });
    await f.page.waitForSelector("[data-action=nudge][data-delta='5000']:not([aria-busy])");
    await f.page.clock.runFor(2500);
    // A fresh state, so the page is still live at the end of the hold.
    f.live.send({ ...paused, seq: ++seq });
    await listen(f);
    const box = (await f.page.locator("[data-action=resume]").boundingBox())!;
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.clock.runFor(300);
    f.live.send({ v: 1, type: "ack", id: second.id, result: "refused", reason: "stale" });
    await f.page.waitForFunction(() => document.getElementById("spoken")!.textContent!.startsWith("Too late"));
    await f.page.clock.runFor(600);
    await f.page.mouse.up();
    assert.deepEqual(commands(f).length, 3);
    assert.equal((await heard(f)).length, 1);
    await f.context.close();
  });

  it("a warning with Undo is said once, and not again after a refusal or a short Not live", async () => {
    const f = await connected(FOLLOWING);
    const link = { mode: "following", state: "locked", canUndo: true, announcement: { kind: "resynced_back", seconds: 30 } };
    const warned = { ...FOLLOWING, link, allowed: ["pause", "undo_resync"] };
    await listen(f);
    f.live.send({ ...warned, seq: ++seq });
    await f.page.waitForSelector(".notice [data-action=undo_resync]");
    assert.deepEqual(await heard(f), ["Resynced, 30 s back. Undo goes back and stops following."]);
    await f.page.clock.runFor(2950);
    f.live.send({ ...warned, seq: ++seq });
    await f.page.clock.runFor(1000);
    await answer(f, "[data-action=pause]", "refused");
    await f.page.clock.runFor(4500);
    await f.page.waitForSelector(".cl .lbl >> text=Not live");
    f.live.send({ ...warned, seq: ++seq });
    await f.page.waitForSelector(".notice [data-action=undo_resync]");
    // "Live again" waits for "Not live" to have had its time.
    await f.page.clock.runFor(2800);
    assert.deepEqual(await heard(f), [REFUSAL_WORDS.would_stop_following, "Not live. Times are estimates.", "Live again"]);
    f.live.send({ ...warned, seq: ++seq });
    await f.page.click("[data-action=undo_resync]");
    await f.page.waitForSelector("[data-action=undo_resync][aria-busy]");
    await f.page.clock.runFor(1100);
    assert.deepEqual(await heard(f), [], "Undo reading Sending… says nothing");
    f.live.send({ ...warned, seq: ++seq, link: { ...link, announcement: { kind: "resynced_back", seconds: 45 } } });
    await f.page.waitForSelector(".notice >> text=45 s");
    assert.deepEqual(await heard(f), ["Resynced, 45 s back. Undo goes back and stops following."]);
    await f.context.close();
  });

  it("a lost link is said once while its age counts up; no \"Computer not connected\" on the way back", async () => {
    const f = await connected(MANUAL);
    await listen(f);
    f.live.refuse = true;
    await f.live.close(1006);
    await f.page.clock.runFor(11_000);
    await f.page.waitForSelector("text=Last seen");
    assert.deepEqual(await heard(f), [PHONE_LOST]);
    await f.page.focus("[data-action=reconnect]");
    const seen = await f.page.locator(".gel .lbl").innerText();
    await f.page.clock.runFor(3000);
    assert.notEqual(await f.page.locator(".gel .lbl").innerText(), seen);
    assert.deepEqual(await heard(f), [], "the age alone");
    assert.equal(await f.page.evaluate(() => document.activeElement?.getAttribute("data-action")), "reconnect");
    f.live.refuse = false;
    await f.page.click("[data-action=reconnect]");
    await f.page.clock.runFor(1000);
    assert.equal(f.live.sent.filter((t) => t.includes('"hello"')).length, 2, "connected again");
    assert.equal(await f.page.locator(".plate .h").innerText(), "Not connected", "welcomed, no state yet");
    assert.deepEqual(await heard(f), []);
    await then(f, {}, "[data-action=pause]");
    assert.deepEqual(await heard(f), ["Live again"]);
    await f.live.close(1006);
    await f.page.clock.runFor(100);
    f.live.refuse = true;
    await f.live.close(1006);
    await f.page.clock.runFor(11_000);
    await f.page.waitForSelector("text=Last seen");
    assert.deepEqual(await heard(f), [PHONE_LOST], "lost again, once");
    await f.context.close();
  });

  it("a computer that is in but silent after a reconnect keeps the one plate", async () => {
    const f = await connected(MANUAL);
    f.live.refuse = true;
    await f.live.close(1006);
    await f.page.clock.runFor(11_000);
    await f.page.waitForSelector("text=Last seen");
    await listen(f);
    f.live.refuse = false;
    await f.page.click("[data-action=reconnect]");
    for (let k = 0; k < 6; k += 1) {
      await f.page.clock.runFor(4000);
      assert.equal(await f.page.locator(".plate .h").innerText(), "Not connected");
    }
    assert.deepEqual(await heard(f), []);
    f.live.send({ v: 1, type: "host_status", connected: false });
    await f.page.waitForSelector(".plate >> text=Computer not connected");
    assert.deepEqual(await heard(f), [HOST_LOST]);
    await f.context.close();
  });

  it("the region is emptied after ten seconds, without a session too", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844, clock: true, signedIn: true });
    await f.page.waitForSelector("text=Signed in on this phone");
    await f.page.fill("#class-code", "KXPD");
    await f.page.click("[data-action=control]");
    await f.page.waitForSelector("#class-code-error");
    await f.page.clock.runFor(9000);
    assert.equal(await region(f), "Codes are 8 letters");
    await f.page.clock.runFor(1500);
    assert.equal(await region(f), "");
    assert.equal(await f.page.locator("#class-code-error").count(), 1, "the line stays");
    await f.context.close();
  });

  it("Last seen is written only when its words change", async () => {
    const f = await connected(MANUAL);
    f.live.refuse = true;
    await f.live.close(1006);
    await f.page.clock.runFor(11_000);
    await f.page.waitForSelector("text=Last seen");
    await f.page.evaluate(() => {
      const written: string[] = [];
      (globalThis as unknown as { __written: string[] }).__written = written;
      const lbl = document.querySelector(".gel .lbl")!;
      new MutationObserver(() => written.push(lbl.textContent ?? "")).observe(lbl, { childList: true, characterData: true, subtree: true });
    });
    await f.page.clock.runFor(3000);
    const written = await f.page.evaluate(() => (globalThis as unknown as { __written: string[] }).__written);
    assert.ok(written.length >= 2);
    assert.equal(new Set(written).size, written.length, written.join());
    await f.context.close();
  });

  it("connecting is said once when the wake lock is refused", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844, clock: true, welcome: null, wake: "refused", answers: { control: [{ status: 200, body: { controllerToken: TOKEN } }] } });
    await listen(f);
    await f.page.fill("#class-code", "KXPDRMTB");
    await f.page.fill("#control-code", "KXPDRMTB");
    await f.page.click("[data-action=control]");
    await f.page.waitForSelector("text=Connecting to the class");
    await f.page.clock.runFor(500);
    assert.deepEqual(await heard(f), [CONNECTING]);
    await f.context.close();
  });

  it("a code error is said once when the sign-in answer comes after it, and again when made again", async () => {
    let signedInAnswers = (): void => undefined;
    const sessionsAfter = new Promise<void>((r) => (signedInAnswers = r));
    const f = await openCompanion(browser, { width: 390, height: 844, clock: true, signedIn: true, sessionsAfter });
    await listen(f);
    // With no answer the form for someone signed out shows after 3 s (issue #1311). The key is
    // pressed with no focus and nothing typed, so the later answer may still draw the other form.
    await f.page.clock.runFor(3100);
    await f.page.evaluate(() => document.querySelector<HTMLElement>("[data-action=control]")!.click());
    await f.page.waitForSelector("#class-code-error");
    signedInAnswers();
    await f.page.waitForSelector("text=Signed in on this phone");
    assert.deepEqual(await heard(f), ["Codes are 8 letters"]);
    await f.page.clock.runFor(3000);
    await f.page.click("[data-action=control]");
    await f.page.waitForFunction(() => document.getElementById("spoken")!.textContent!.endsWith("\u00a0"));
    assert.deepEqual(await heard(f), ["Codes are 8 letters\u00a0"]);
    assert.deepEqual(await liveRegions(f), ["spoken"]);
    await f.context.close();
  });

  it("the pages of a dropped phone and an ended session are said by their titles, once (issue #1302)", async () => {
    for (const [reason, title] of [["dropped", DROPPED_TITLE], ["host_ended", ENDED_TITLE]] as const) {
      const f = await connected(MANUAL);
      await listen(f);
      f.live.send({ v: 1, type: "ended", reason });
      await f.page.waitForSelector(`h1 >> text=${title}`);
      await f.page.clock.runFor(12_000);
      assert.deepEqual(await heard(f), [title]);
      await f.context.close();
    }
  });

  it("two phones already is said once, and a refused Start too (issue #1302)", async () => {
    const full = await openCompanion(browser, { width: 390, height: 844, clock: true, answers: { control: [{ status: 409, body: { error: "controllers_full" } }] } });
    await listen(full);
    await full.page.fill("#class-code", "KXPDRMTB");
    await full.page.fill("#control-code", "KXPDRMTB");
    await full.page.click("[data-action=control]");
    await full.page.waitForSelector(`h1 >> text=${FULL_TITLE}`);
    await full.page.clock.runFor(12_000);
    assert.deepEqual(await heard(full), [FULL_TITLE]);
    await full.context.close();

    const f = await connected({ ...FOLLOWING, status: "not_started", allowed: ["start"] });
    await listen(f);
    const box = (await f.page.locator("[data-action=start]").boundingBox())!;
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.clock.runFor(900);
    await f.page.mouse.up();
    f.live.send({ v: 1, type: "ack", id: commands(f)[0].id, result: "refused", reason: "stale" });
    await f.page.clock.runFor(1000);
    assert.deepEqual(await heard(f), [REFUSAL_WORDS.stale]);
    await f.context.close();
  });

  it("\"Two phones already\" is not said again by typing after another try's error (issue #1302)", async () => {
    const f = await openCompanion(browser, { width: 390, height: 844, clock: true, answers: { control: [{ status: 409, body: { error: "controllers_full" } }, { status: 403, body: { error: "invalid_code" } }] } });
    await listen(f);
    await f.page.fill("#class-code", "KXPDRMTB");
    await f.page.fill("#control-code", "KXPDRMTB");
    await f.page.click("[data-action=control]");
    await f.page.waitForSelector(`h1 >> text=${FULL_TITLE}`);
    await f.page.clock.runFor(4000);
    await f.page.fill("#control-code", "KXPDRMTC");
    await f.page.click("[data-action=control]");
    await f.page.waitForSelector("#control-code-error");
    await f.page.clock.runFor(4500);
    assert.equal((await heard(f)).length, 2, "the title and the error");
    await f.page.locator("#control-code").press("B");
    await f.page.waitForSelector("#control-code-error", { state: "detached" });
    await f.page.clock.runFor(12_000);
    assert.deepEqual(await heard(f), []);
    await f.context.close();
  });
});
