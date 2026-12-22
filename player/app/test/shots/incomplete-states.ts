// The "list incomplete" states of the class list (docs/design/class-list.md, "A list that is
// incomplete"; mock-ups mockups/class-list-incomplete.html, -offline and -empty): one answer for each
// status with rows and with none, as the views the shell would send. The screenshot run renders each
// at every size. All classes are made up; nothing of the class that failed is in any view.
import type { ListRow } from "../../src/core/list/rows.ts";
import { PAIRED, SYNCED, view } from "../unit/list-fixtures.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import type { State } from "./states.ts";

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
  ];
};
