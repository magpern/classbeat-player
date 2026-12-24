// The fake's page headers (test/lib/site-files.ts): the page's CSP is set once, under one name, and
// no reply's own header can replace it or add a second one, whatever case its name is in (#422 N5).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WEB_DIR } from "../lib/browser.ts";
import { cacheOf, withCsp } from "../lib/site-files.ts";

const CSP = "default-src 'self'";
const cspNames = (h: Record<string, string>): string[] => Object.keys(h).filter((k) => k.toLowerCase() === "content-security-policy");

describe("the page headers", () => {
  it("say how long a page and its files are kept, as the backend's do", () => {
    const policy = readFileSync(join(WEB_DIR, "..", "backend", "src", "player_backend", "site_page_policy.py"), "utf8");
    const constant = (name: string): string | undefined => new RegExp(`^${name}: Final = "([^"]+)"$`, "m").exec(policy)?.[1];
    assert.deepEqual(cacheOf("index.html", false), { "Cache-Control": constant("PAGE_CACHE") });
    assert.deepEqual(cacheOf("site.js", false), { "Cache-Control": constant("CACHE") });
  });

  it("carry the page's CSP once, beside the reply's other headers", () => {
    assert.deepEqual(withCsp(CSP), { "Content-Security-Policy": CSP });
    const h = withCsp(CSP, { "Cache-Control": "no-store", "Retry-After": "300" });
    assert.deepEqual(h, { "Cache-Control": "no-store", "Retry-After": "300", "Content-Security-Policy": CSP });
    assert.deepEqual(cspNames(h), ["Content-Security-Policy"]);
  });

  for (const name of ["Content-Security-Policy", "content-security-policy", "CONTENT-SECURITY-POLICY", "Content-security-Policy"]) {
    it(`refuse a reply's own CSP header: ${name}`, () => {
      assert.throws(() => withCsp(CSP, { [name]: "default-src *" }), /may not set the page's CSP/);
    });
  }
});
