// A class that could not be saved (docs/design/class-list.md): the model tells a failed write from
// every other end of a sync, the sync tries again by itself, and the words of the four cells.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { screenOf } from "../../src/core/list/screen.ts";
import { FIRST_BACKOFF_MS } from "../../src/core/sync/backoff-policy.ts";
import { syncView } from "../../src/core/sync/view.ts";
import { NOW, rows, view } from "./list-fixtures.ts";
import { diskRig, DOCS } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { INITIAL } from "../../src/core/sync/sync-model.ts";
import { changeOf, err, ID_A, ID_B, OFFLINE, ok, page } from "./sync-fixtures.ts";

const DETAIL = "The classes could not be saved on this computer. Trying again later.";
let r: DiskRig;
beforeEach(() => {
  r = diskRig();
});
afterEach(() => r.end());
const settle = (): Promise<void> => new Promise((x) => setTimeout(x, 15));

for (const write of ["keep", "remove", "commit"] as const) {
  test(`a ${write} that fails: waiting, could not be saved; the sync asks again by itself, and a write that works ends it`, async () => {
    r.filled([ID_A]);
    r.changes = (after) => ok(after < 7 ? page([changeOf(ID_A, 6, null), changeOf(ID_B, 7, DOCS[ID_B])], 7) : page([], after));
    r.failing.add(write);
    const s = await r.start();
    assert.deepEqual([s.view().status, s.view().unsaved], ["waiting", true]);
    const pages = r.pages;
    // Nobody asks: only the timer.
    await r.fire(FIRST_BACKOFF_MS);
    assert.ok(r.pages > pages);
    assert.deepEqual([s.view().status, s.view().unsaved], ["waiting", true]);
    r.failing.clear();
    await r.fire(2 * FIRST_BACKOFF_MS);
    assert.deepEqual([s.view().status, s.view().unsaved, s.list().map((x) => x.title)], ["synced", false, ["Bravo"]]);
    assert.ok(!JSON.stringify(s.view()).includes("ENOSPC"));
  });
}

test("a server fault, a rate limit and no answer are not it, and each clears it; so does the next run", async () => {
  r.filled([ID_A]);
  const fresh = r.changes;
  for (const answer of [err(503, {}), err(429, {}, 60), OFFLINE]) {
    r.failing.add("commit");
    r.changes = fresh;
    const s = await r.start();
    assert.equal(s.view().unsaved, true);
    r.failing.clear();
    r.changes = () => answer;
    const told = r.told;
    s.syncNow();
    assert.deepEqual([s.view().status, s.view().unsaved], ["syncing", false]);
    await settle();
    assert.equal(s.view().unsaved, false);
    assert.ok(r.told > told, "the list is told");
  }
});

test("the view says it only while the status is waiting, and the pairing's end clears it", () => {
  for (const status of ["syncing", "synced", "offline", "expired", "unpaired"] as const) assert.equal(syncView({ ...INITIAL, unsaved: true, status }).unsaved, false, status);
  assert.equal(syncView({ ...INITIAL, unsaved: true, status: "waiting" }).unsaved, true);
});

test("the four cells: the same detail with and without a class; a server fault keeps its own", () => {
  const some = rows(["Alpha", "Beta"]);
  const at = (listed: boolean, incomplete: boolean, unsaved: boolean) =>
    screenOf(view({ rows: listed ? some : [], sync: { status: "waiting", unsaved, incomplete, classes: listed ? 2 : 0 } }), { filter: "", selectedId: null, lastStartedId: null }, NOW);
  for (const listed of [true, false]) {
    for (const incomplete of [true, false]) {
      const s = at(listed, incomplete, true);
      // With no row the line is as tall as "Paired as …" too, so that a sync moves nothing.
      const holds = listed ? {} : { holds: "Paired as ana@example.com, “Studio PC”" };
      assert.deepEqual(s.status, { marker: "away", text: "Sync is waiting", detail: DETAIL, ...holds });
      assert.equal(s.plate, null);
      assert.equal(s.second?.text ?? null, listed && incomplete ? "List incomplete" : null);
      const body = s.body.kind === "panel" ? [s.body.panel.heading, s.body.panel.text] : s.body.kind;
      if (listed) assert.equal(body, "list");
      else assert.deepEqual(body, incomplete ? ["The class list is incomplete", "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly."] : ["No classes yet", "Classes you send to the player appear here."]);
      const server = at(listed, incomplete, false);
      assert.equal(server.status?.detail, `The server is busy or not answering well. Trying again later.${listed ? " Saved classes still play." : ""}`);
      assert.deepEqual([server.announce, server.announceAgain], [s.announce, s.announceAgain], "nothing more is announced");
    }
  }
});
