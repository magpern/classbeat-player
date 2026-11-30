// The shots run's deadline (tools/deadline.ts, #1104), with no browser: a planted hang fails fast and names what it waited for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeBounded, DeadlineError, withDeadline } from "../tools/deadline.ts";

test("work that finishes in time gives its value", async () => {
  assert.equal(await withDeadline("a shot", 1000, async () => 7), 7);
});

test("a hang fails fast and names the shot it waited for", async () => {
  const started = Date.now();
  await assert.rejects(withDeadline("shot drop-burst at 1920x1080", 50, new Promise<never>(() => {})), (e: unknown) => {
    assert.ok(e instanceof DeadlineError);
    assert.match(e.message, /waiting for: shot drop-burst at 1920x1080/);
    return true;
  });
  assert.ok(Date.now() - started < 2000);
});

test("work that fails in time keeps its own error", async () => {
  await assert.rejects(withDeadline("x", 1000, Promise.reject(new Error("boom"))), /boom/);
});

test("a close that never finishes is reported, not waited for", async () => {
  const msg = await closeBounded(() => new Promise<never>(() => {}), 50);
  assert.match(msg ?? "", /the browser to close/);
  assert.equal(await closeBounded(async () => undefined, 50), null);
});
