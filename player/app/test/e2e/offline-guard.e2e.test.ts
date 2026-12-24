// The e2e suite's network guard can fail (issue #1332): the application's main process runs under the
// unit tests' guard (main-netguard.ts), and a name it asks for outside the machine fails the test that
// closes it, with the name. Nothing is sent: the guard throws before the lookup.
import assert from "node:assert/strict";
import { it } from "node:test";
import { closeApp, launch } from "./launch.ts";

it("refuses a name asked by the app's main process, and fails the close with it", async () => {
  const { app } = await launch({ page: "list" });
  const answered = await app.evaluate(() => fetch("http://outside.test/").then(() => "sent", (e: { cause?: Error }) => e.cause?.message ?? String(e)));
  assert.match(answered, /netguard: .*outside\.test/);
  await assert.rejects(closeApp(app), /the app asked outside the machine: .*outside\.test/);
});

it("lets the machine itself be asked, and closes clean", async () => {
  const { app } = await launch({ page: "list" });
  const answered = await app.evaluate(() => fetch("http://127.0.0.1:9/").then(() => "sent", (e: { cause?: Error }) => e.cause?.message ?? String(e)));
  assert.doesNotMatch(answered, /netguard/);
  await closeApp(app);
});
