// Every page of the app's own, in every state, brought up as the app brings it up (issue #1370; the
// states of app-rider-join.md, app-modes.md, class-list.md, app-follow.md and app-room-display.md).
// The class view is the rider page's own (web/, rider.md "Large text") and is not here.
import { classDoc, ID } from "../room-fakes.ts";
import { type Answers, openPhonePage, type PhonePage, settle } from "./phone-page.ts";
import { DONE, ENDED, DROPPED, LOST, RUNNING, Rider, WELCOME, WELCOME_AWAY, type Platform } from "./rider-page.ts";
import type { Browser } from "playwright-core";

export type Size = readonly [number, number];
export interface Shown {
  readonly p: PhonePage;
  close(): Promise<void>;
}
export interface State {
  /** Only the Android app has it: the iOS app reads no music (reader-platform.ts). */
  readonly android?: true;
  /** The focus is on a field with a mistake. */
  readonly error?: true;
  /** The page's text that says the state is up. */
  readonly says: string;
  bring(browser: Browser, dir: string, platform: Platform, size: Size): Promise<Shown>;
}

const rider = (says: string, bring: (r: Rider) => Promise<void>, answers: Record<string, unknown> = {}, error?: true): State => ({
  says,
  ...(error ? { error } : {}),
  async bring(browser, dir, platform, size) {
    const r = await Rider.open(browser, dir, platform, size, true, answers);
    await bring(r);
    return r;
  },
});

const answer = (status: number, error: string): unknown => ({ result: "answer", status, body: { error } });
const toDetails = async (r: Rider): Promise<void> => {
  await r.page.fill("#rider-code", "KXPDRMTB");
  await r.tap("Continue");
};
const ended = (code: number | null, frame: unknown) => async (r: Rider): Promise<void> => {
  await r.inClass(RUNNING);
  if (frame !== null) await r.frame(frame);
  if (code !== null) await r.closed(code);
};

const RIDER_STATES: Readonly<Record<string, State>> = {
  code: rider("Class code", async () => undefined),
  "code-unpaired": rider("pair this phone", async () => undefined, { instructorWay: { way: "pair" } }),
  // The widest letters there are: a typed code is whole.
  "code-typed": rider("Class code", async (r) => {
    await r.page.fill("#rider-code", "WWWWWWWW");
  }),
  "code-error": rider("Codes are 8 letters.", async (r) => {
    await r.page.fill("#rider-code", "KXP");
    await r.tap("Continue");
  }, {}, true),
  "code-removed": rider("removed you", ended(null, DROPPED)),
  "code-ended": rider("The class has ended", ended(null, ENDED)),
  "code-not-confirmed": rider("Still in rider mode", (r) => r.tap("Switch to instructor mode"), { askInstructorMode: { result: "notConfirmed" } }),
  details: rider("Join the class", toDetails),
  "details-error": rider("Type a nickname", async (r) => {
    await toDetails(r);
    await r.tap("Join the class");
  }, {}, true),
  "details-remembered": rider("Forget", async (r) => {
    await r.join();
    await r.answer();
    await r.frame(WELCOME);
    await r.frame(RUNNING);
    await r.tap("My numbers");
    await r.tap("Done");
    await r.page.reload();
    await r.settle();
    await toDetails(r);
  }),
  "details-plate": rider("Too many tries.", async (r) => {
    await r.join();
    await r.answer(answer(429, "too_many_requests"));
  }),
  "not-joined": rider("Could not join", async (r) => {
    await r.join();
    await r.answer(answer(403, "cannot_join"));
  }),
  "no-connection": rider("Try again", async (r) => {
    await r.join();
    await r.answer({ result: "unreachable" });
  }),
  joining: rider("Joining the class", (r) => r.join()),
  "joining-no-connection": rider("No connection", async (r) => {
    await r.join();
    await r.answer();
    await r.run(10_250);
  }),
  waiting: rider("Waiting for the instructor", async (r) => {
    await r.join();
    await r.answer();
    await r.frame(WELCOME_AWAY);
  }),
  "waiting-reconnecting": rider("Reconnecting", async (r) => {
    await r.join();
    await r.answer();
    await r.frame(WELCOME_AWAY);
    await r.closed(LOST);
  }),
  "my-numbers": rider("My numbers", async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
  }),
  "my-numbers-error": rider("My numbers", async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    await r.page.fill("#rider-ftp", "9");
    await r.tap("Done");
  }, {}, true),
  "leave-ask": rider("Leave the class?", async (r) => {
    await r.inClass(RUNNING);
    await r.back();
  }),
  "sensor-sheet": rider("cannot connect to a sensor", async (r) => {
    await r.inClass(RUNNING);
    await r.tap("Connect a sensor");
  }),
  "class-complete": rider("Class complete", (r) => r.inClass(RUNNING, DONE)),
};

const ROW = (n: number, title: string, rest: object = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, title, minutes: 45, songs: 11, source: "none", ...rest });
const ROWS = [ROW(1, "Hill repeats"), ROW(2, "Wednesday intermediates, threshold", { notUpdated: true }), ROW(3, "Endurance", { needsNewer: true, source: "swedebeat" })];

const list = (says: string, reply: object, hash = ""): State => ({
  says,
  async bring(browser, dir, platform, size) {
    const p = await openPhonePage(browser, dir, `instructor.html${hash}`, size, { listClasses: reply, syncNow: reply }, platform, "", true);
    await settle(p.page);
    await p.page.clock.runFor(100);
    return { p, close: () => p.close() };
  },
});

const LIST_STATES: Readonly<Record<string, State>> = {
  list: list("Up to date", { classes: ROWS, status: "synced" }),
  "list-syncing": list("Syncing", { classes: ROWS, status: "syncing" }),
  "list-offline": list("Offline", { classes: ROWS, status: "offline" }),
  "list-waiting": list("Sync is waiting", { classes: ROWS, status: "waiting" }),
  "list-expired": list("Pair again", { classes: ROWS, status: "expired" }),
  "list-expired-empty": list("No classes are saved", { classes: [], status: "expired" }),
  "list-expired-incomplete": list("Pair again", { classes: ROWS, status: "expired", incomplete: true }),
  "list-incomplete": list("List incomplete", { classes: ROWS, status: "synced", incomplete: true }),
  "list-incomplete-empty": list("none is shown yet", { classes: [], status: "synced", incomplete: true }),
  "list-unavailable": list("could not be read", { classes: [], status: "unavailable" }),
  "list-not-opened": list("cannot be opened", { classes: ROWS, status: "synced" }, "#class-newer"),
};

const doc = classDoc();
const sheet = (says: string, again: boolean): State => ({
  says,
  android: true,
  async bring(browser, dir, platform, size) {
    const answers: Answers = { listClasses: { classes: [ROW(1, "Hill repeats", { id: ID })], status: "synced" }, syncNow: { classes: [], status: "synced" }, getClass: { document: doc }, followAccess: { granted: false }, openFollowSetting: { opened: true } };
    const p = await openPhonePage(browser, dir, `room.html?id=${ID}`, size, answers, platform, "", true);
    await p.page.waitForSelector(".room");
    await p.page.evaluate(() => document.fonts.ready);
    await p.page.clock.runFor(650);
    await p.page.mouse.click(Math.round(size[0] / 2), Math.round(size[1] / 3));
    await p.page.clock.runFor(650);
    await p.page.click(".band .btn.follow");
    await p.page.clock.runFor(300);
    if (again) {
      await p.page.click(".follow-sheet [data-action=open_setting]");
      await p.page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
      await p.page.clock.runFor(300);
    }
    // The fade runs on real time, not the page's paused clock.
    await p.page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    await settle(p.page);
    return { p, close: () => p.close() };
  },
});

export const STATES: Readonly<Record<string, State>> = {
  ...RIDER_STATES,
  ...LIST_STATES,
  "follow-ask": sheet("Follow the music on this phone", false),
  "follow-still-off": sheet("still off", true),
};
