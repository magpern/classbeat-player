// What rider mode tells a screen reader (issue #1295): the page's state as the rider page's rule
// reads it (web/src/rider/core/spoken.ts), in the app's words. Pure; no page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_SENSORS_HEARD, opened, tell } from "../../../web/src/rider/core/spoken.ts";
import { CODE_ERROR, continueCode, ended, start } from "../src/rider/flow.ts";
import { screenOf } from "../src/rider/spoken.ts";
import type { Shown } from "../src/rider/spoken.ts";

const page = (over: Partial<Shown>): Shown => ({ flow: start(true, null), at: 0, sheet: false, strip: null, sensors: NO_SENSORS_HEARD, presses: 0, ...over });

test("the page as it opens tells nothing, and a form's error again after another press", () => {
  const wrong = continueCode(start(true, null));
  let told = opened(screenOf(page({})));
  const at = (ms: number, presses: number): string | null => {
    const s = tell(told, screenOf(page({ flow: wrong, at: ms, presses })));
    told = s.told;
    return s.words;
  };
  assert.equal(at(1_000, 1), CODE_ERROR);
  assert.ok(!at(20_000, 1), "drawn again");
  assert.equal(at(40_000, 2), CODE_ERROR, "Continue again");
});

test("an ending is told as its plate, heading then detail, and nothing of fields or the strip with it", () => {
  const s = screenOf(page({ flow: ended(start(true, null), "lapsed") }));
  assert.equal(s.end, "You were away too long. Join again to get back in.");
  assert.deepEqual([s.error, s.plate, s.link], [null, null, null]);
});

test("'Still in rider mode' is told while it shows on step 1", () => {
  assert.equal(screenOf(page({ strip: "Still in rider mode. Instructor mode opens only after your screen lock." })).plate, "Still in rider mode. Instructor mode opens only after your screen lock.");
});
