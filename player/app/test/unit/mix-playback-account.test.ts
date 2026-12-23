// A mix download that has not begun when the computer is paired to another account (#1139, #1167): the class in progress is the
// earlier account's, so nothing of it is downloaded with the new account. Through the shell's own join of mix playback
// (main/mix/playback-setup.ts), with a stand-in for Electron, the real controller and a cache that only records what it is asked.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { classMixOf } from "../../src/core/mix/class-mix.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { MixView } from "../../src/core/mix/view.ts";
import { createController } from "../../src/main/controller.ts";
import { createPlays } from "../../src/main/mix/plays.ts";
import type { MixSetup } from "../../src/main/mix/setup.ts";
import { loadExample } from "./fixtures.ts";

const electron = { app: {}, protocol: {}, session: { defaultSession: { protocol: { handle: () => undefined } } } };
(globalThis as unknown as { __electron: typeof electron }).__electron = electron;
registerHooks({
  resolve: (name, context, next) =>
    name === "electron" ? { url: "data:text/javascript,export const { app, protocol, session } = globalThis.__electron;", format: "module", shortCircuit: true } : next(name, context),
});
const { setupPlayback } = await import("../../src/main/mix/playback-setup.ts");

const DOC = loadExample(join("valid", "class-swedebeat-mix-no-offset-exact-fit.json"));
const TEXT = JSON.stringify(DOC);
const MIX_ID = classMixOf(DOC.music)?.id ?? assert.fail("the class names no mix");

/** Ann's computer, not signed in yet: the open class names a mix and no download has begun. */
function shell(owner: "ann" | null) {
  let account = "ann";
  let signedIn = false;
  const downloads: [string, string][] = [];
  const controller = createController(() => 0);
  const mix = {
    cache: {
      download: async (a: string, id: string) => (downloads.push([a, id]), "complete" as const),
      open: () => null,
      played: () => undefined,
      evict: async () => 0,
    },
    service: { view: (): MixView => ({ ...MIX_DISABLED, state: signedIn ? "signed_in" : "signed_out" }) },
    account: () => account,
  } as unknown as MixSetup;
  const room = { trusted: () => ({ roomId: 9 }), sendMix: () => undefined } as unknown as Parameters<typeof setupPlayback>[3];
  const sync = { mixes: () => [], spared: () => [], named: () => null, watch: () => () => undefined, oneLook: (fn: () => void) => fn() } as unknown as Parameters<typeof setupPlayback>[4];
  const { player } = setupPlayback(mix, createPlays(), controller, room, sync);
  assert.equal(controller.open("a", TEXT, owner).error, null);
  controller.command({ type: "start" });
  player.snapshot(controller.snapshot());
  assert.deepEqual(downloads, [], "no download has begun");
  return {
    controller,
    downloads,
    /** The computer is now `next`'s, which is signed in to Swedebeat. */
    signIn(next: "ann" | "bob"): void {
      account = next;
      signedIn = true;
      controller.accountPaired(next);
      player.snapshot(controller.snapshot());
      controller.command({ type: "pause" });
      controller.command({ type: "resume" });
    },
  };
}

test("the account changed before the download began: the earlier one's class has nothing downloaded with the new account", () => {
  const s = shell("ann");
  s.signIn("bob");
  assert.equal(s.controller.snapshot().view?.status, "running", "the class goes on");
  assert.deepEqual(s.downloads, []);
});

test("the same account signs in, or the class is from a file: the download begins with the account paired now", () => {
  for (const [owner, next] of [["ann", "ann"], [null, "bob"]] as const) {
    const s = shell(owner);
    s.signIn(next);
    assert.deepEqual(s.downloads, [[next, MIX_ID]], `${owner} then ${next}`);
  }
});
