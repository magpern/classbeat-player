// The font each served page asks for first (issue #1188): in Chrome, on the fake site with the
// pages' own policies and no network. In every first view of a page the preloaded face is used, its
// file is fetched once, and it is asked for ahead of the script. Nothing here measures a time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { PRELOADS, fontFaces } from "../../src/design/preload.ts";
import type { Wanted } from "../../src/design/preload.ts";
import { WEB_DIR, DIST } from "../lib/browser.ts";
import { launchOffline, openCompanion } from "../lib/companion-fake.ts";
import { examples, SECRET43 } from "../lib/live-examples.ts";
import { BASE_DOC } from "../lib/play-states.ts";
import { CLASS_ID, classScript, openPlay } from "../lib/play-fake.ts";
import { openRider } from "../lib/rider-fake.ts";
import { IN, RUN, inClass } from "../lib/rider-stages.ts";

interface View {
  readonly page: Page;
  close(): Promise<void>;
}

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const tokens = readFileSync(join(WEB_DIR, "src", "design", "tokens.css"), "utf8");
const SIZE = { width: 390, height: 844 } as const;
const STATE = examples("companion-state", "valid").find((e) => e.name.endsWith("/resync-announced.json"))?.value;

const VIEWS: readonly { name: string; folder: keyof typeof PRELOADS; open: () => Promise<View> }[] = [
  {
    name: "companion, getting control",
    folder: "control",
    open: async () => {
      const f = await openCompanion(browser, { ...SIZE });
      await f.page.waitForSelector("h1");
      return { page: f.page, close: () => f.context.close() };
    },
  },
  {
    name: "companion, the class",
    folder: "control",
    open: async () => {
      const f = await openCompanion(browser, { ...SIZE, stored: `cbp_ctl_${SECRET43}` });
      for (let i = 0; i < 300 && !f.live.sent.length; i++) await f.page.waitForTimeout(20);
      f.live.send(STATE);
      await f.page.waitForSelector(".run .gel-num");
      return { page: f.page, close: () => f.context.close() };
    },
  },
  {
    name: "rider, joining",
    folder: "j",
    open: async () => {
      const f = await openRider(browser, { ...SIZE });
      await f.page.waitForSelector("h1");
      return { page: f.page, close: () => f.context.close() };
    },
  },
  {
    name: "rider, the class",
    folder: "j",
    open: async () => {
      const f = await openRider(browser, { ...SIZE, clock: true, ...IN });
      await inClass(RUN)(f);
      await f.page.waitForSelector(".run .gel-num");
      return { page: f.page, close: () => f.context.close() };
    },
  },
  {
    name: "play, the class list",
    folder: "site/play",
    open: async () => {
      const f = await openPlay(browser, { ...SIZE, script: classScript(BASE_DOC), clock: false });
      await f.page.waitForSelector(".row .len");
      return { page: f.page, close: () => f.context.close() };
    },
  },
  {
    name: "play, a class on the room screen",
    folder: "site/play",
    open: async () => {
      const f = await openPlay(browser, { ...SIZE, hash: `#${CLASS_ID}`, script: classScript(BASE_DOC), clock: false });
      await f.page.waitForSelector(".intro .facts .v");
      return { page: f.page, close: () => f.context.close() };
    },
  },
];

/** The page's preload links, the files it fetched (in the order it asked) and the faces it asked for. */
const seen = async (page: Page): Promise<{ links: string[]; fetched: string[]; faces: string[] }> => {
  const inPage = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      links: [...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"]')].map((l) => l.href),
      faces: [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family.replaceAll('"', "")} ${f.weight}`),
    };
  });
  return { ...inPage, fetched: (await page.requests()).map((r) => r.url()) };
};

const facesOf = (wanted: readonly Wanted[]) =>
  wanted.flatMap(({ token, weight }) => {
    const family = new RegExp(`${token}:\\s*"([^"]+)"`).exec(tokens)?.[1];
    return fontFaces(tokens).filter((f) => f.family === family && f.weight === weight);
  });

describe("the font a page asks for first", () => {
  for (const view of VIEWS) {
    it(`${view.name}: the preloaded face is used, fetched once and asked for ahead of the script`, async () => {
      const v = await view.open();
      const s = await seen(v.page);
      const wanted = facesOf(PRELOADS[view.folder]);
      assert.deepEqual(s.links.map((l) => l.split("/").pop()), wanted.map((f) => f.file), "the links of the built page");
      const fonts = s.fetched.filter((u) => u.endsWith(".woff2"));
      assert.deepEqual(fonts, [...new Set(fonts)], "a font was fetched twice");
      const script = s.fetched.findIndex((u) => u.endsWith(".js"));
      for (const link of s.links) {
        const at = s.fetched.indexOf(link);
        assert.ok(at >= 0 && at < script, `${link} was not asked for ahead of the script: ${s.fetched.join(" ")}`);
      }
      for (const f of wanted) assert.ok(s.faces.includes(`${f.family} ${f.weight}`), `${f.file} is preloaded and not used: ${s.faces.join()}`);
      await v.close();
    });
  }

  it("every served page that has preloads is covered", () => {
    assert.deepEqual([...new Set(VIEWS.map((v) => v.folder))].sort(), Object.keys(PRELOADS).sort());
    for (const folder of Object.keys(PRELOADS)) assert.match(readFileSync(join(DIST, folder, "index.html"), "utf8"), /rel="preload"/);
  });
});
