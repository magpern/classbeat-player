// The app's own pages with the phone's text at 100 to 200 % (issue #1370; docs/design/app.md, "Large
// text on the app's pages"), in headless Chrome, built as shipped: every page of large-text-states.ts,
// at the sizes of the spec and both ways up, in the Android app's page and, at the two sizes furthest
// apart and the two ends of the text sizes, in the iOS app's, which loads the same pages. The text size
// changes under a page that is up, as Android's `textZoom` does. Pictures at the reference phone and at
// the smallest one, at 200 %, go to screenshots/. No device, no network, no account.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { LEAVE_WAIT_MS } from "../../src/rider/leave-guard.ts";
import { errorInSight, faults, sizeFaults, textSizes, type Words } from "./large-text-faults.ts";
import { STATES, type Size } from "./large-text-states.ts";
import { buildSite, INSIDE_INSETS, launchChrome, openPhonePage, settle, shoot } from "./phone-page.ts";
import { PLATFORMS, Rider, RUNNING } from "./rider-page.ts";

const SIZES: readonly Size[] = [[390, 844], [844, 390], [360, 640], [640, 360], [768, 1024], [1024, 768], ...INSIDE_INSETS];
const PERCENTS = [100, 130, 150, 190, 200] as const;
// The iOS app's pages are the same files: the smallest phone upright and the tablet on its side, at the ends.
const COVER = {
  web: { sizes: SIZES, percents: PERCENTS },
  ios: { sizes: [[360, 640], [1024, 768]] as readonly Size[], percents: [100, 200] as const },
};
const PICTURED = ["390x844", "844x390", "360x640", "640x360"];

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

/** Two rendering steps in which every ResizeObserver made before has had its say (web/test/lib/text-size.ts). */
const observed = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (let k = 0; k < 2; k++) {
      await new Promise<void>((done) => {
        const o = new ResizeObserver(() => {
          o.disconnect();
          done();
        });
        o.observe(document.body);
      });
    }
  });

/** The page's text at `percent` of its ordinary size. */
async function atSize(page: Page, percent: number): Promise<void> {
  await page.evaluate((p) => document.documentElement.style.setProperty("-webkit-text-size-adjust", `${p}%`), percent);
  await observed(page);
  await settle(page);
  await observed(page);
}

for (const [app, platform] of PLATFORMS) {
  for (const [state, { says, error, android, bring }] of Object.entries(STATES)) {
    if (android && platform === "ios") continue;
    test(`${app}, ${state}: at 100 to 200 % nothing covers anything and every key is reached`, async () => {
      const { sizes, percents } = COVER[platform];
      // The sizes side by side, each in a window of its own: this is most of what the job's time goes to.
      const wrong = await Promise.all(sizes.map(async (size) => {
        const found: string[] = [];
        const shown = await bring(browser, site.dir, platform, size);
        const { page } = shown.p;
        let ordinary: Words[] = [];
        for (const percent of percents) {
          await atSize(page, percent);
          const at = `${size.join("x")} at ${percent} %`;
          assert.ok((await page.locator("body").innerText()).includes(says), `${state} is not up, ${at}`);
          if (error) found.push(...(await errorInSight(page)).map((f) => `${at}: ${f}`));
          found.push(...(await faults(page)).map((f) => `${at}: ${f}`));
          if (percent === 100) ordinary = await textSizes(page);
          if (percent === 200) found.push(...sizeFaults(ordinary, await textSizes(page)).map((f) => `${at}: ${f}`));
          if (percent === 200 && platform === "web" && PICTURED.includes(size.join("x"))) await shoot(page, `large-${state}-${size.join("x")}`);
        }
        await shown.close();
        return found;
      }));
      assert.deepEqual(wrong.flat(), []);
    });
  }
}

// The status words take a second line rather than being drawn smaller.
test("at 200 %, the status words and the Unpair key are twice their size at 100 %", async () => {
  const sizeOf = (page: Page): Promise<number[]> => page.evaluate(() => [...document.querySelectorAll(".status .ok, .status .away, .status .kl")].filter((e) => e.textContent !== "").map((e) => parseFloat(getComputedStyle(e).fontSize)));
  for (const status of ["waiting", "synced"]) {
    for (const size of [[360, 640], [640, 360]] as const) {
      const reply = { classes: [], status, incomplete: status === "synced" };
      const p = await openPhonePage(browser, site.dir, "instructor.html", size, { listClasses: reply, syncNow: reply }, "web", "", true);
      await settle(p.page);
      const ordinary = await sizeOf(p.page);
      assert.equal(ordinary.length, 2);
      await atSize(p.page, 200);
      assert.deepEqual((await sizeOf(p.page)).map((v, i) => Math.round((v / ordinary[i]!) * 100)), [200, 200], `${status} at ${size.join("x")}`);
      await p.close();
    }
  }
});

// A text size set before the app is opened: the page fits as it is first drawn.
test("a page opened with the text already large is as one whose text grew", async () => {
  for (const size of [[390, 844], [640, 360]] as const) {
    for (const [path, platform] of [["rider.html", "web"], ["instructor.html", "web"]] as const) {
      const list = { classes: [], status: "expired" };
      const answers = { instructorWay: { way: "pair" }, listClasses: list, syncNow: list };
      const p = await openPhonePage(browser, site.dir, path, size, answers, platform, 'addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("-webkit-text-size-adjust", "200%"));', true);
      await settle(p.page);
      await observed(p.page);
      assert.deepEqual(await faults(p.page), [], `${path} at ${size.join("x")}`);
      await p.close();
    }
  }
});

// Only where the field would cut it is the nickname's placeholder under the asked size, and then as large as it fits.
test("the nickname's placeholder is as large as asked wherever it fits", async () => {
  for (const size of [[360, 640], [390, 844], [768, 1024]] as const) {
    const r = await Rider.open(browser, site.dir, "web", size, true);
    await r.page.fill("#rider-code", "KXPDRMTB");
    await r.tap("Continue");
    const read = (): Promise<{ drawn: number; fits: number }> =>
      r.page.evaluate(() => {
        const field = document.querySelector<HTMLInputElement>("#rider-nickname")!;
        const of = getComputedStyle(field, "::placeholder");
        const word = document.createElement("span");
        for (const p of ["font-family", "font-weight", "letter-spacing"]) word.style.setProperty(p, of.getPropertyValue(p));
        word.style.cssText += "font-size:100px;position:absolute;white-space:pre;-webkit-text-size-adjust:none";
        word.textContent = field.placeholder;
        document.body.append(word);
        const em = word.getBoundingClientRect().width / 100;
        word.remove();
        const s = getComputedStyle(field);
        return { drawn: parseFloat(of.fontSize), fits: (field.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) / em };
      });
    const ordinary = (await read()).drawn;
    for (const percent of [130, 200]) {
      await atSize(r.page, percent);
      const { drawn, fits } = await read();
      const asked = (ordinary * percent) / 100;
      // Within 2 px of the most there is room for: what the rule keeps for a mistake's wider border.
      assert.ok(drawn <= asked + 0.5 && drawn >= Math.min(asked, fits - 2) - 0.5, `${size.join("x")} at ${percent} %: ${drawn}, asked ${asked}, fits ${fits}`);
    }
    await r.close();
  }
});

// External display, no class open (app-room-display.md): one line and no key, at the room's sizes.
test("the idle external display holds its line at 100 to 200 %", async () => {
  for (const name of ["display.html", "display-rider.html"]) {
    for (const size of [[1920, 1080], [1280, 720]] as const) {
      const p = await openPhonePage(browser, site.dir, name, size, {}, "web", "", true);
      for (const percent of PERCENTS) {
        await atSize(p.page, percent);
        assert.deepEqual(await faults(p.page), [], `${name} at ${size.join("x")}, ${percent} %`);
      }
      await p.close();
    }
  }
});

// The press that finds a mistake, with the text already large: the field and its error are brought up.
const MISTAKES: Readonly<Record<string, (r: Rider) => Promise<void>>> = {
  "the class code": async (r) => {
    await r.page.fill("#rider-code", "KXP");
    await r.tap("Continue");
  },
  "the nickname": async (r) => {
    await r.page.fill("#rider-code", "KXPDRMTB");
    await r.tap("Continue");
    await r.tap("Join the class");
  },
  "a number in My numbers": async (r) => {
    await r.inClass(RUNNING);
    await r.tap("My numbers");
    await r.page.fill("#rider-ftp", "9");
    await r.tap("Done");
  },
};

for (const [what, make] of Object.entries(MISTAKES)) {
  test(`a mistake in ${what}, found at 200 %: the field and its error are on the screen`, async () => {
    for (const size of SIZES) {
      const r = await Rider.open(browser, site.dir, "web", size, true);
      await atSize(r.page, 200);
      await make(r);
      await atSize(r.page, 200);
      assert.deepEqual(await errorInSight(r.page), [], size.join("x"));
      await r.close();
    }
  });
}

test("at 200 %, a tap on Keep riding keeps riding and a tap on Leave leaves", async () => {
  for (const [, platform] of PLATFORMS) {
    for (const size of SIZES) {
      const r = await Rider.open(browser, site.dir, platform, size, true);
      await r.inClass(RUNNING);
      await atSize(r.page, 200);
      await r.back();
      await atSize(r.page, 200);
      await r.run(LEAVE_WAIT_MS);
      await r.tap("Keep riding");
      assert.equal(await r.key("My numbers").count(), 1, `${size.join("x")}: still in the class`);
      await r.back();
      await atSize(r.page, 200);
      await r.run(LEAVE_WAIT_MS);
      await r.tap("Leave");
      assert.equal(await r.page.locator("#rider-code").count(), 1, `${size.join("x")}: left`);
      await r.close();
    }
  }
});
