// The shots run's progress watchdog (tools/watchdog.ts, #1104), with no browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { StallError, Watchdog } from "../tools/watchdog.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("it fires when progress stops, naming the last item finished and the one waited on", async () => {
  const w = new Watchdog();
  const started = Date.now();
  await assert.rejects(w.watch("the shared-1 check", 150, async () => {
    w.begin("case sway 1");
    w.begin("case sway 2");
    await new Promise<never>(() => {});
  }, 20), (e: unknown) => {
    assert.ok(e instanceof StallError);
    assert.match(e.message, /in the shared-1 check; last finished: case sway 1; waiting on: case sway 2/);
    return true;
  });
  assert.ok(Date.now() - started < 3000);
});

test("it does not fire on a slow stage that keeps making progress", async () => {
  const w = new Watchdog();
  const out = await w.watch("a slow stage", 150, async () => {
    for (let i = 0; i < 8; i++) { await sleep(60); w.begin(`item ${i}`); } // 480 ms in all, over three times the idle bound
    return "done";
  }, 20);
  assert.equal(out, "done");
});

test("a stage that fails keeps its own error", async () => {
  const w = new Watchdog();
  await assert.rejects(w.watch("x", 1000, async () => { throw new Error("boom"); }), /boom/);
});
