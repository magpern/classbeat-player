// Where the focus is, in what order a page is read, and what is announced by itself, in rider mode
// (issue #1199; docs/design/app-rider-join.md, "Keyboard, screen reader and focus"): a test for each row
// of that table, in the Android app's page and the iOS app's, in headless Chrome.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { buildSite, launchChrome } from "./phone-page.ts";
import { DONE, DROPPED, LOST, PLATFORMS, RUNNING, Rider, WELCOME, WELCOME_AWAY } from "./rider-page.ts";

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

const PRIVACY = "Your instructor sees your nickname. FTP and max heart rate stay on this phone and are never sent.";
const FIELDS = ["rider-nickname", "rider-ftp", "rider-hrmax", "[Remember on this phone]"];
const CODE = "Class code KXPD-RMTB";
const REFUSED = { result: "answer", status: 404, body: { error: "cannot_join" } };

for (const [name, platform] of PLATFORMS) {
  const it = (what: string, body: (r: Rider) => Promise<void>): void =>
    void test(`${name}: ${what}`, async () => {
      const r = await Rider.open(browser, site.dir, platform);
      await body(r);
      await r.close();
    });

  it("step 1 and a code of the wrong shape", async (r) => {
    assert.equal(await r.focused(), "rider-code");
    assert.deepEqual(await r.said(), []);
    await r.page.fill("#rider-code", "KXPD");
    await r.tap("Continue");
    assert.equal(await r.focused(), "rider-code");
    assert.deepEqual(await r.said(), ["status: Codes are 8 letters."]);
    assert.deepEqual((await r.order()).slice(2, 6), ["Type the class code from the room screen.", "rider-code", "Codes are 8 letters.", "[Continue]"]);
    // A held Enter is one press: the error is not shown again and again, nor the next page's field pressed.
    await r.page.fill("#rider-code", "KXPDRMT");
    for (let i = 0; i < 4; i++) await r.page.keyboard.down("Enter");
    await r.page.keyboard.up("Enter");
    // The first saying has its time before the next.
    await r.run(3_000);
    assert.deepEqual(await r.said(), ["status: Codes are 8 letters."]);
    await r.page.fill("#rider-code", "KXPDRMTB");
    for (let i = 0; i < 4; i++) await r.page.keyboard.down("Enter");
    await r.page.keyboard.up("Enter");
    assert.deepEqual([await r.focused(), await r.said()], ["rider-nickname", []]);
    // Held on "Back" it goes back once: its repeats, now in the code field, do not continue again.
    await r.tabTo("Back");
    for (let i = 0; i < 4; i++) await r.page.keyboard.down("Enter");
    await r.page.keyboard.up("Enter");
    assert.equal(await r.focused(), "rider-code");
    await r.page.fill("#rider-code", "KXPD");
    await r.tap("Continue");
    await r.said();
    // Pressed again: the same error is not said a second time.
    await r.tap("Continue");
    assert.deepEqual(await r.said(), []);
    await r.page.fill("#rider-code", "KXPDRMTB");
    await r.tap("Continue");
    await r.tap("Back");
    assert.deepEqual([await r.focused(), await r.page.inputValue("#rider-code")], ["rider-code", "KXPD-RMTB"]);
  });

  it("step 2: its order, a field in error, the switch and Forget", async (r) => {
    await r.fill("");
    assert.deepEqual(await r.order(), ["Rider mode", "Join the class", CODE, PRIVACY, ...FIELDS, "[Back]", "[Join the class]"]);
    await r.page.fill("#rider-hrmax", "999");
    await r.said();
    await r.tap("Join the class");
    assert.equal(await r.focused(), "rider-nickname", "the first field in error");
    assert.deepEqual(await r.said(), ["status: Type a nickname, 1 to 24 characters. Max heart rate is a whole number from 80 to 230."]);
    // Typing takes this field's error away; the focus and the caret stay, and the other error is not said again.
    await r.page.keyboard.type("Ana");
    await r.page.keyboard.press("ArrowLeft");
    await r.page.keyboard.type("n");
    assert.deepEqual([await r.focused(), await r.page.inputValue("#rider-nickname"), await r.said()], ["rider-nickname", "Anna", []]);
    await r.tap("Join the class");
    assert.equal(await r.focused(), "rider-hrmax");
    await r.page.fill("#rider-hrmax", "185");
    // The switch keeps the focus it is pressed with.
    await r.page.getByRole("switch").focus();
    await r.page.keyboard.press("Space");
    assert.equal(await r.focused(), "key Remember on this phone");
    assert.equal(await r.page.getByRole("switch").getAttribute("aria-checked"), "false");
    await r.page.keyboard.press("Space");
    // Remembered, and back on the form: Forget shows, and the heading has the focus when it goes.
    await r.tap("Join the class");
    await r.answer({ result: "unreachable" });
    await r.tap("Try again");
    assert.equal(await r.focused(), "rider-nickname");
    assert.deepEqual((await r.order()).slice(-3), ["[Join the class]", "[Back]", "[Forget]"]);
    await r.tap("Forget");
    assert.equal(await r.focused(), "heading Join the class");
    assert.deepEqual([await r.page.inputValue("#rider-ftp"), await r.page.inputValue("#rider-nickname"), await r.remembered()], ["", "Anna", null]);
  });

  it("the server's answers: a plate on step 2, and the pages that say why not", async (r) => {
    await r.join();
    await r.said();
    await r.answer({ result: "answer", status: 429, body: null });
    assert.equal(await r.focused(), "rider-nickname");
    await r.run(3_000);
    assert.deepEqual(await r.said(), ["status: Too many tries. Wait a minute and try again."]);
    assert.deepEqual((await r.order()).slice(0, 5), ["Rider mode", "Join the class", CODE, "Too many tries.Wait a minute and try again.", PRIVACY]);
    for (const [answer, title, line] of [
      [REFUSED, "Could not join", "Check the code with your instructor."],
      [{ result: "unreachable" }, "No connection", "Check your phone's network, then try again."],
    ] as const) {
      await r.tap("Join the class");
      await r.answer(answer);
      assert.equal(await r.focused(), `heading ${title}`);
      assert.deepEqual(await r.order(), ["Rider mode", title, line, CODE, "[Try again]"]);
      const described = await r.page.locator("h1").evaluate((h) => document.getElementById(h.getAttribute("aria-describedby") ?? "")?.textContent);
      assert.equal(described, line, "the heading is said with its line");
      await r.tap("Try again");
      assert.equal(await r.focused(), "rider-nickname");
    }
  });

  it("joining: the heading, then the plate once, after 10 s, however many tries fail", async (r) => {
    await r.join();
    const page = ["Rider mode", "Joining the class", CODE, "Getting you into the class", ...FIELDS, "[Leave]"];
    assert.deepEqual([await r.focused(), await r.said(), await r.order()], ["heading Joining the class", ["status: Getting you into the class"], page]);
    // Not answered: there is no plate, however long it takes.
    await r.run(30_000);
    assert.deepEqual([await r.order(), await r.said()], [page, []]);
    await r.answer();
    await r.tabTo("Leave");
    await r.run(9_900);
    assert.deepEqual([await r.order(), await r.said()], [page, []]);
    await r.run(500);
    const plated = page.toSpliced(4, 0, "No connection");
    assert.deepEqual([await r.order(), await r.said(), await r.focused()], [plated, ["status: No connection"], "key Leave"]);
    for (let i = 0; i < 4; i++) {
      await r.closed(LOST);
      await r.run(5_000);
      await r.event({ kind: "opened" });
    }
    assert.ok((await r.calls()).filter((c) => c === "open").length === 5, "it keeps trying");
    assert.deepEqual([await r.order(), await r.said(), await r.focused()], [plated, [], "key Leave"]);
    // In: the plate goes with the page.
    await r.frame(WELCOME_AWAY);
    assert.ok(!(await r.order()).includes("No connection"));
  });

  it("waiting: the heading; Reconnecting said when it comes and not when it goes, and the focus stays", async (r) => {
    await r.join();
    await r.answer();
    await r.said();
    await r.frame(WELCOME_AWAY);
    const page = ["Waiting for the instructor", "You are in. The class shows here when the instructor is back.", "Joined as Anna", "[Leave]"];
    assert.deepEqual([await r.focused(), await r.order()], ["heading Waiting for the instructor", page]);
    await r.run(3_000);
    assert.deepEqual(await r.said(), ["status: Joined as Anna"]);
    await r.tabTo("Leave");
    await r.closed(LOST);
    await r.run(3_000);
    assert.deepEqual([await r.order(), await r.said(), await r.focused()], [page.toSpliced(2, 0, "Reconnecting"), ["status: Reconnecting"], "key Leave"]);
    await r.event({ kind: "opened" });
    await r.run(3_000);
    assert.deepEqual(await r.said(), []);
    await r.frame(WELCOME_AWAY);
    assert.deepEqual([await r.order(), await r.said(), await r.focused()], [page, [], "key Leave"]);
  });

  it("the class: the view itself, and nothing in it moves the focus", async (r) => {
    await r.inClass();
    await r.said();
    await r.frame(RUNNING);
    assert.equal(await r.focused(), "the view");
    assert.deepEqual((await r.order()).map((x) => x.replace(/^4.*/, "the gel")), [".top", "the gel", ".clock", ".effort", ".coming", "[My numbers]", "[Connect a sensor]"]);
    assert.equal(await r.key("Leave").count(), 0, "no Leave over the class");
    await r.closed(LOST);
    await r.run(5_000);
    assert.deepEqual([await r.focused(), await r.said()], ["the view", ["status: Reconnecting", "status: Joined as Anna"]]);
    await r.tabTo("My numbers");
    await r.frame(WELCOME);
    await r.frame({ ...RUNNING, seq: 13, now: { ...(RUNNING.now as object), index: 5 } });
    assert.deepEqual([await r.focused(), await r.said()], ["key My numbers", []]);
    await r.frame(WELCOME_AWAY);
    await r.run(3_000);
    assert.deepEqual([await r.focused(), await r.said()], ["key My numbers", ["status: Waiting for the instructor"]]);
  });

  it("My numbers: its heading and order, an error, Forget, Done and the question's way back", async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    const note = "Used on this phone to work out your effort. Never sent.";
    assert.deepEqual([await r.focused(), await r.order()], ["heading My numbers", ["My numbers", note, ...FIELDS.slice(1), "[Forget]", "[Done]", "[Leave]"]]);
    assert.deepEqual(await r.tabTo("Leave"), ["rider-ftp", "rider-hrmax", "key Remember on this phone", "key Forget", "key Done", "key Leave"]);
    // The question, and back: the sheet as it was, with what was typed.
    await r.page.fill("#rider-ftp", "26");
    await r.said();
    await r.tap("Leave");
    assert.deepEqual([await r.focused(), await r.order()], ["key Keep riding", ["Leave the class?", "To join again, type the class code again.", "[Leave]", "[Keep riding]"]]);
    const dialog = r.page.getByRole("alertdialog", { name: "Leave the class?" });
    assert.equal(await dialog.evaluate((d) => document.getElementById(d.getAttribute("aria-describedby") ?? "")?.textContent), "To join again, type the class code again.");
    // The dialog is inside the page's one `main`, which has no other role.
    assert.deepEqual(await r.page.evaluate(() => [...document.querySelectorAll("main, [role=alertdialog]")].map((e) => [e.tagName, e.getAttribute("role"), e.contains(document.activeElement)])), [["MAIN", null, true], ["DIV", "alertdialog", true]]);
    await r.tap("Keep riding");
    assert.deepEqual([await r.focused(), await r.page.inputValue("#rider-ftp")], ["key Leave", "26"]);
    await r.tap("Done");
    await r.run(3_000);
    assert.deepEqual([await r.focused(), await r.said()], ["rider-ftp", ["status: FTP is a whole number from 50 to 600."]]);
    await r.tap("Forget");
    assert.equal(await r.focused(), "heading My numbers");
    // A state that comes under the sheet leaves it alone.
    await r.page.locator("#rider-hrmax").focus();
    await r.frame({ ...RUNNING, seq: 13 });
    assert.equal(await r.focused(), "rider-hrmax");
    await r.tap("Done");
    assert.equal(await r.focused(), "key My numbers");
  });

  it("the sensor sheet: the app's own words, its heading and order, and the ways to close it", async (r) => {
    await r.inClass(RUNNING);
    const sheet = ["This app cannot connect to a sensor yet", "Readings stay on this phone. Nothing is sent, saved or compared.", "[Done]"];
    const opened = async (): Promise<void> => {
      assert.deepEqual([await r.focused(), await r.order()], [`heading ${sheet[0]}`, sheet]);
      assert.doesNotMatch(await r.page.innerText("body"), /browser|this page|Chrome|build/i);
      assert.deepEqual(await r.tabTo("Done"), ["key Done"]);
    };
    const calls = (await r.calls()).length;
    for (const press of [
      () => r.tap("Connect a sensor"),
      () => r.tabTo("Connect a sensor").then(() => r.page.keyboard.press("Enter")),
      () => r.key("Connect a sensor").evaluate((k: HTMLElement) => k.click()),
    ]) {
      await press();
      await r.settle();
      await opened();
      // A state that comes under it leaves it, and its focus, alone.
      await r.frame({ ...RUNNING, seq: 13 });
      assert.equal(await r.focused(), "key Done");
      await r.page.keyboard.press("Enter");
      await r.settle();
      assert.equal(await r.focused(), "the view");
    }
    assert.equal((await r.calls()).slice(calls).filter((c) => c !== "receive").length, 0, "the sheet asks native code for nothing");
    // Android's Back closes it, and does not ask to leave.
    await r.tap("Connect a sensor");
    if (platform === "web") {
      await r.back();
      assert.equal(await r.focused(), "the view");
      await r.tap("Connect a sensor");
    }
    await r.frame({ ...DONE, seq: 14 });
    assert.equal(await r.focused(), "heading Class complete");
  });

  it("Class complete: its heading, also when My numbers had the focus, and after the sheet", async (r) => {
    await r.inClass(RUNNING);
    await r.tabTo("My numbers");
    await r.frame(DONE);
    assert.equal(await r.focused(), "heading Class complete");
    assert.deepEqual(await r.order(), [".top", "Class complete45:00 ridden", "Thank you for riding.", "[Leave]"]);
    assert.deepEqual(await r.tabTo("Leave"), ["key Leave"]);
    // The class goes on after all: the view has no such heading, so it takes the focus itself.
    await r.page.locator("[role=heading]").focus();
    await r.frame({ ...RUNNING, seq: 14 });
    assert.equal(await r.focused(), "the view");
    await r.tap("My numbers");
    await r.page.locator("#rider-ftp").focus();
    await r.frame({ ...DONE, seq: 15 });
    assert.deepEqual([await r.focused(), await r.page.locator("h1").textContent()], ["rider-ftp", "My numbers"]);
    await r.tap("Done");
    assert.equal(await r.focused(), "heading Class complete");
  });

  it("removed and lapsed: step 1, its field, and the plate once", async (r) => {
    for (const [end, words, spoken] of [
      [(): Promise<void> => r.frame(DROPPED), "The instructor removed you from this classTo join again, type the class code again.", "The instructor removed you from this class. To join again, type the class code again."],
      [(): Promise<void> => r.closed(4401), "You were away too longJoin again to get back in.", "You were away too long. Join again to get back in."],
    ] as const) {
      await r.inClass(RUNNING);
      await r.said();
      await end();
      await r.run(3_000);
      assert.deepEqual([await r.focused(), await r.said(), (await r.order()).slice(0, 4)], ["rider-code", [`status: ${spoken}`], ["Rider mode", "Join a class", words, "Type the class code from the room screen."]]);
      await r.run(5_000);
      assert.deepEqual(await r.said(), []);
    }
  });
}

test("Android's Back: it asks on every joined page, is Keep riding on the question, and closes My numbers", async () => {
  const pages: [string, string, (r: Rider) => Promise<void>][] = [
    ["heading Joining the class", "No connection", (r) => r.run(11_000)],
    ["heading Waiting for the instructor", "Reconnecting", async (r) => {
      await r.frame(WELCOME_AWAY);
      await r.closed(LOST);
    }],
    ["key My numbers", "", (r) => r.frame(WELCOME).then(() => r.frame(RUNNING))],
    ["heading Class complete", "", (r) => r.frame(DONE)],
  ];
  const r = await Rider.open(browser, site.dir, "web");
  await r.join();
  await r.answer();
  for (const [back, plate, bring] of pages) {
    await bring(r);
    const page = await r.order();
    if (plate !== "") assert.ok(page.includes(plate), back);
    for (const keep of [() => r.tap("Keep riding"), r.back]) {
      await r.said();
      await r.back();
      assert.equal(await r.focused(), "key Keep riding");
      await keep();
      assert.deepEqual([await r.focused(), await r.order()], [back, page]);
      assert.ok(!(await r.said()).some((s) => /Reconnecting|No connection/.test(s)), "a plate that was said is not said again");
    }
  }
  await r.frame({ ...RUNNING, seq: 14 });
  await r.tap("My numbers");
  // On the question My numbers asked, Back goes back to it; on the sheet, it closes it.
  await r.tap("Leave");
  await r.back();
  assert.equal(await r.focused(), "key Leave");
  await r.back();
  assert.equal(await r.focused(), "key My numbers");
  // The class completes behind the question: it stays until it is answered.
  await r.back();
  await r.frame({ ...DONE, seq: 15 });
  assert.equal(await r.focused(), "key Keep riding");
  await r.tap("Keep riding");
  assert.equal(await r.focused(), "heading Class complete");
  await r.close();
});
