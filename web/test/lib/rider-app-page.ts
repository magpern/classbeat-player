// The phone apps' rider page (player/mobile) in the rider page's fake site, for the checks of what the
// two pages share: the apps write a page in its place (rider/patch.ts), where the browser page puts a
// new one on the screen. The app itself runs, from its source; native code is a stand-in that lets
// every join in and then says what the test wants. No network, no phone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { WEB_DIR } from "./browser.ts";
import { examples } from "./live-examples.ts";
import type { RiderFake } from "./rider-fake.ts";
import type { State } from "./rider-stages.ts";
import { observed } from "./text-size.ts";

const APP = "../player/mobile/src/rider/app.ts";
const STYLE = "../player/mobile/src/modes/app.css";

let bundle: Promise<string> | null = null;
const code = (): Promise<string> =>
  (bundle ??= build({
    absWorkingDir: WEB_DIR,
    stdin: {
      contents: `import { RiderModeApp } from ${JSON.stringify(APP)}; import { unavailableSource } from "./src/sensors/source.ts"; Object.assign(globalThis, { RiderModeApp, unavailableSource });`,
      resolveDir: WEB_DIR,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    target: "chrome130",
    write: false,
    logLevel: "silent",
  }).then((r) => r.outputFiles[0].text));

/** Puts the apps' page in place of the browser's, on its first step. */
export async function startApp(f: RiderFake): Promise<void> {
  await f.page.evaluate(await code());
  await f.page.evaluate((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [sheet];
    const spoken = document.createElement("div");
    spoken.id = "spoken";
    spoken.className = "unsaid";
    document.body.replaceChildren(spoken);
    const w = globalThis as unknown as { RiderModeApp: new (native: unknown, host: Element, source: unknown) => void; unavailableSource: () => unknown; __tell: ((e: unknown) => void)[] };
    w.__tell = [];
    const never = (): Promise<unknown> => new Promise(() => undefined);
    const native = { instructorWay: async () => ({ way: "lock" }), askInstructorMode: never, join: async () => ({ result: "joined" }), open: async () => ({ result: "opening" }), receive: () => new Promise((tell) => w.__tell.push(tell)), leave: async () => ({ result: "left" }) };
    new w.RiderModeApp(native, document.body, w.unavailableSource());
  }, readFileSync(join(WEB_DIR, STYLE), "utf8"));
  await f.page.fill("#rider-code", "KXPDRMTB");
  await f.page.click("[data-action=continue]");
  await f.page.waitForSelector("#rider-nickname");
}

/** The app is let into the class and hears `state`: the class view. */
export async function appInClass(f: RiderFake, state: State): Promise<void> {
  await f.page.fill("#rider-nickname", "Anna");
  await f.page.click("[data-action=join]");
  const welcome = examples("welcome-rider", "valid").find((e) => e.name.endsWith("/host-in.json"))!.value;
  for (const message of [welcome, state]) {
    await f.page.waitForFunction(() => (globalThis as unknown as { __tell: unknown[] }).__tell.length > 0);
    await f.page.evaluate((text) => (globalThis as unknown as { __tell: ((e: unknown) => void)[] }).__tell.pop()!({ kind: "frame", text }), JSON.stringify(message));
  }
  await f.page.waitForSelector(".run");
  await observed(f.page);
}
