// When a 401 means "your session ended" (docs/design/site.md, "Pages and their addresses").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { afterNotSignedIn } from "../../src/site/core/session-seen.ts";

describe("a 401", () => {
  it("is no ended session for a page that never saw one, however often", () => {
    assert.equal(afterNotSignedIn("unknown"), "unknown");
    assert.equal(afterNotSignedIn(afterNotSignedIn("unknown")), "unknown");
  });

  it("is an ended session once one was seen, and stays one", () => {
    assert.equal(afterNotSignedIn("in"), "ended");
    assert.equal(afterNotSignedIn("ended"), "ended");
  });
});
