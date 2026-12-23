// The rider page's shared renderers and the phone apps' "Leave" (issue #1199;
// docs/design/app-rider-join.md, "Leaving"): with a leave handler each renderer shows one "Leave",
// last on its page, and with none (the browser page) none, and the page is as it was. Drawn alone
// in headless Chrome from an in-memory bundle: no site, no network.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { WEB_DIR, launch, newPage } from "../lib/browser.ts";

const ENTRY = `
  import { joinPage, numbersSheet } from "./src/rider/render/form.ts";
  import { waitingPage } from "./src/rider/render/pages.ts";
  import { RiderRun } from "./src/rider/render/run.ts";
  import { initialForm } from "./src/rider/core/join.ts";
  const nothing = () => undefined;
  const base = { typed: nothing, join: nothing, remember: nothing, forget: nothing, done: nothing };
  const form = (busy) => ({ ...initialForm("KXPD-RMTB", true, { ftp: 250, hrmax: 185 }), busy });
  const top = { alert: null, who: "Joined as Anna", time: "23:41", timeLabel: "left" };
  const RUN = { kind: "run", top, gel: { blank: false, zone: 4, name: "Threshold", down: false, label: "" }, clock: null, effort: null, coming: [], done: false };
  const DONE = { ...RUN, top: { ...top, time: "42:00", timeLabel: "ridden" }, gel: { blank: true, name: "Class complete", sub: "42:00 ridden" }, coming: null, done: true };
  const h = (leave) => (leave ? { ...base, leave } : base);
  const run = (view) => (leave) => { const r = new RiderRun(nothing, nothing, leave); r.update(view, true); return r.root; };
  const PAGES = {
    form: (leave) => joinPage(form(false), h(leave)),
    joining: (leave) => joinPage(form(true), h(leave)),
    waiting: (leave) => waitingPage("Joined as Anna", false, false, leave ?? undefined),
    sheet: (leave) => numbersSheet(form(false), h(leave)),
    running: run(RUN),
    complete: run(DONE),
  };
  globalThis.__draw = (name, withLeave) => {
    globalThis.__left = 0;
    document.body.replaceChildren(PAGES[name](withLeave ? () => void globalThis.__left++ : null));
  };
  // The class view's top line: what is put into the page while its time runs and a plate comes and goes.
  globalThis.__top = (withLeave) => {
    const r = new RiderRun(nothing, nothing, withLeave ? nothing : null);
    document.body.replaceChildren(r.root);
    const seen = [];
    const show = (alert, time) => {
      const status = r.root.querySelector("[role=status]");
      r.update({ ...RUN, top: { ...top, alert, time } }, true);
      const now = r.root.querySelector("[role=status]");
      seen.push([r.root.querySelector(".top .ct").textContent, now?.textContent ?? null, now !== null && now !== status]);
    };
    show(null, "23:41"); show(null, "23:40"); show("Reconnecting", "23:39"); show("Reconnecting", "23:38"); show(null, "23:37"); show("Waiting for the instructor", "23:37");
    return seen;
  };
  // Class complete with the focus on "Leave", then a late change of the sensors: whether the key still has it.
  globalThis.__late = () => {
    const r = new RiderRun(nothing, nothing, nothing);
    document.body.replaceChildren(r.root);
    const key = (action, label) => ({ block: null, key: { action, label, dis: false } });
    r.update(DONE, true, key("sensors", "Sensors"));
    const leave = r.root.querySelector("[data-action=leave]");
    leave.focus();
    r.update(DONE, true, key("reconnect_sensor", "Reconnect"));
    return document.activeElement === leave;
  };
`;

type Name = "form" | "joining" | "waiting" | "sheet" | "running" | "complete";
interface Globals {
  __draw(name: Name, withLeave: boolean): void;
  __top(withLeave: boolean): [string, string | null, boolean][];
  __late(): boolean;
  __left: number;
}

let browser: Browser;
let page: Page;
before(async () => {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: WEB_DIR, loader: "ts" }, bundle: true, format: "iife", target: "chrome130", write: false, absWorkingDir: WEB_DIR, logLevel: "silent" });
  browser = await launch();
  page = await newPage(browser, { width: 390, height: 844 });
  await page.addScriptTag({ content: out.outputFiles[0].text });
});
after(async () => {
  await browser?.close();
});

const draw = async (name: Name, withLeave: boolean): Promise<string> => {
  await page.evaluate(([n, l]) => (globalThis as unknown as Globals).__draw(n, l), [name, withLeave] as const);
  return /<body>([^]*)<\/body>/.exec(await page.content())![1];
};
/** Every control's name, in the order of the page. */
const controls = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll("button, input")].map((e) => (e instanceof HTMLInputElement ? e.id : (e.querySelector(".kl")?.textContent ?? ""))));
const LEAVE = '<button class="key full" type="button" data-action="leave"><span class="kl" data-tier="minor" data-lines="2">Leave</span></button>';

describe("a leave handler", () => {
  const WITH: readonly [Name, readonly string[]][] = [
    ["joining", ["rider-nickname", "rider-ftp", "rider-hrmax", "Remember on this phone", "Leave"]],
    ["waiting", ["Leave"]],
    ["sheet", ["rider-ftp", "rider-hrmax", "Remember on this phone", "Forget", "Done", "Leave"]],
    ["complete", ["Leave"]],
  ];
  for (const [name, want] of WITH) {
    it(`${name}: "Leave" is there once, last, never the main key, and a press calls the handler once`, async () => {
      await draw(name, true);
      assert.deepEqual(await controls(), want);
      const key = page.getByRole("button", { name: "Leave", exact: true });
      assert.equal(await key.evaluate((k) => k.classList.contains("main") || k.hasAttribute("aria-disabled")), false);
      await key.evaluate((k: HTMLElement) => k.click());
      assert.equal(await page.evaluate(() => (globalThis as unknown as Globals).__left), 1);
    });
  }

  it("joining: it takes the place of Joining…; waiting: it comes after the wake line; complete: a heading", async () => {
    assert.ok(!(await draw("joining", true)).includes("Joining…"));
    await draw("waiting", true);
    assert.match(await page.evaluate(() => document.body.textContent ?? ""), /Set your screen to stay onLeave$/);
    await draw("complete", true);
    assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Class complete");
  });

  it("changes nothing on the join form and in the class view", async () => {
    for (const name of ["form", "running"] as const) assert.equal(await draw(name, true), await draw(name, false), name);
  });

  it("complete: a late change of the sensors leaves the key, and its focus, alone", async () => {
    assert.equal(await page.evaluate(() => (globalThis as unknown as Globals).__late()), true);
  });

  it("the class view's plate is put in when it comes, not again with each second", async () => {
    assert.deepEqual(await page.evaluate(() => (globalThis as unknown as Globals).__top(true)), [
      ["23:41left", null, false],
      ["23:40left", null, false],
      ["23:39left", "Reconnecting", true],
      ["23:38left", "Reconnecting", false],
      ["23:37left", null, false],
      ["23:37left", "Waiting for the instructor", true],
    ]);
  });
});

describe("no leave handler (the browser page)", () => {
  it("the class view's top line is drawn anew with each second, as before", async () => {
    assert.deepEqual((await page.evaluate(() => (globalThis as unknown as Globals).__top(false))).map((x) => x[2]), [false, false, true, true, false, true]);
  });

  it("no page has a Leave, and joining keeps its Joining… key", async () => {
    for (const name of ["form", "joining", "waiting", "sheet", "running", "complete"] as const) {
      const html = await draw(name, false);
      assert.ok(!/leave/i.test(html), name);
    }
    await draw("joining", false);
    assert.equal((await controls()).at(-1), "Joining…");
    await draw("complete", false);
    assert.deepEqual(await controls(), []);
    assert.equal(await page.getByRole("heading").count(), 0);
  });

  it("the pages differ from the phone's by the Leave key and what holds it, and by nothing else", async () => {
    const without = async (name: Name, ...changes: readonly (readonly [phone: string, browser: string])[]): Promise<void> => {
      let html = await draw(name, true);
      for (const [phone, own] of changes) {
        assert.ok(html.includes(phone), `${name}: ${html}`);
        html = html.replace(phone, own);
      }
      assert.equal(html, await draw(name, false), name);
    };
    await without("waiting", [`<div class="duo solo">${LEAVE}</div>`, ""]);
    await without("sheet", [`<div class="leave-row">${LEAVE}</div>`, ""]);
    await without("joining", [LEAVE, '<button class="key full dis" type="button" data-action="join" aria-disabled="true"><span class="kl" data-tier="minor" data-lines="2">Joining…</span></button>']);
    await without("complete", [`<nav class="keys">${LEAVE}</nav>`, ""], [' role="heading" aria-level="1"', ""]);
  });
});
