// The "list incomplete" states of the class list (docs/design/class-list.md, "A list that is
// incomplete"; mock-ups mockups/class-list-incomplete.html, -offline and -empty): one answer for each
// status with rows and with none, as the views the shell would send. The screenshot run renders each
// at every size. All classes are made up; nothing of the class that failed is in any view.
import type { ListRow } from "../../src/core/list/rows.ts";
import { INITIAL, step } from "../../src/core/sync/sync-model.ts";
import { syncView } from "../../src/core/sync/view.ts";
import { PAIRED, SYNCED, view } from "../unit/list-fixtures.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import type { State } from "./states.ts";

/** The view of a synced cache of these classes, some of them found damaged by the last read. */
function withDamaged(rows: readonly ListRow[], damaged: readonly string[]): SyncView {
  const held = new Map(rows.map((r) => [r.id, r.hash]));
  return syncView(step({ ...INITIAL, unread: false, status: "synced", held }, { type: "read", damaged, faults: null }, 0).state);
}

export const incompleteStates = (twelve: readonly ListRow[]): readonly State[] => {
  const sync = (rows: readonly ListRow[], over: Partial<SyncView>): SyncView => ({ ...SYNCED, classes: rows.length, incomplete: true, ...over });
  const withRows = (name: string, over: Partial<SyncView>, expired = false): State => ({
    name: `incomplete-${name}`,
    view: view({ rows: [...twelve], sync: sync(twelve, over), ...(expired ? { pairing: { ...PAIRED, pairAgain: true } } : {}) }),
  });
  const noRows = (name: string, over: Partial<SyncView>, expired = false): State => ({
    name: `incomplete-empty-${name}`,
    view: view({ sync: sync([], over), ...(expired ? { pairing: { ...PAIRED, pairAgain: true } } : {}) }),
  });
  return [
    withRows("synced", {}),
    withRows("syncing", { status: "syncing" }),
    withRows("offline", { status: "offline" }),
    withRows("waiting", { status: "waiting" }),
    withRows("expired", { status: "expired" }, true),
    noRows("synced", {}),
    noRows("syncing", { status: "syncing" }),
    noRows("offline", { status: "offline" }),
    noRows("waiting", { status: "waiting" }),
    noRows("expired", { status: "expired" }, true),
    // A sync whose last write to the disk failed ("A class that could not be saved"): the four cells.
    { name: "unsaved", view: view({ rows: [...twelve], sync: sync(twelve, { status: "waiting", unsaved: true, incomplete: false }) }) },
    { name: "unsaved-empty", view: view({ sync: sync([], { status: "waiting", unsaved: true, incomplete: false }) }) },
    withRows("unsaved", { status: "waiting", unsaved: true }),
    noRows("unsaved", { status: "waiting", unsaved: true }),
    // A damaged saved class, as class sync's own model has it: the first of the twelve is not listed.
    { name: "damaged", view: view({ rows: twelve.slice(1), sync: withDamaged(twelve, [twelve[0]!.id]) }) },
    { name: "damaged-all", view: view({ sync: withDamaged(twelve, twelve.map((r) => r.id)) }) },
  ];
};
