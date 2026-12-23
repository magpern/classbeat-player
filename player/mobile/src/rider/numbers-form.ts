// The fields and the switch of rider mode's form and of My numbers, as changes to the page's state
// (docs/design/app-rider-join.md, "What Remember on this phone keeps"). Pure: no DOM, no I/O; the
// edge (app.ts) writes and deletes what the phone remembers.
import { NO_NUMBERS } from "../../../../web/src/rider/core/effort-calc.ts";
import type { MyNumbers } from "../../../../web/src/rider/core/effort-calc.ts";
import { checkFtp, checkHrmax } from "../../../../web/src/rider/core/fields.ts";
import { checkNumbers, typed } from "../../../../web/src/rider/core/join.ts";
import type { FieldName } from "../../../../web/src/rider/core/join.ts";
import type { Flow } from "./flow.ts";

/** What was typed; with My numbers open (`sheet`) a valid number is in use at once. */
export function typedInto(f: Flow, field: FieldName, text: string, sheet: boolean): Flow {
  const take = (v: number | null | "bad", next: (v: number | null) => MyNumbers): MyNumbers => (v === "bad" ? f.mine : next(v));
  let mine = f.mine;
  if (sheet && field === "ftp") mine = take(checkFtp(text), (v) => ({ ...f.mine, ftp: v }));
  if (sheet && field === "hrmax") mine = take(checkHrmax(text), (v) => ({ ...f.mine, hrmax: v }));
  return { ...f, mine, form: typed(f.form, field, text) };
}

/** The "Remember on this phone" switch: nothing where storage cannot be used, or while joining. */
export const rememberPressed = (f: Flow): Flow => (!f.form.storage || f.form.busy ? f : { ...f, form: { ...f.form, remember: !f.form.remember } });

/** "Forget": the switch goes off and the two fields are cleared. */
export function forgotten(f: Flow): Flow {
  const errors = { ...f.form.errors };
  delete errors.ftp;
  delete errors.hrmax;
  return { ...f, mine: NO_NUMBERS, form: { ...f.form, remember: false, remembered: false, typed: { ...f.form.typed, ftp: "", hrmax: "" }, errors } };
}

/** "Done" in My numbers: the numbers in use, or the errors of the fields that are wrong. */
export function donePressed(f: Flow): { readonly flow: Flow; readonly ok: boolean } {
  const c = checkNumbers(f.form);
  return "errors" in c ? { flow: { ...f, form: { ...f.form, errors: c.errors } }, ok: false } : { flow: { ...f, mine: c.numbers }, ok: true };
}
