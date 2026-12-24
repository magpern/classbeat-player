// What was asked for before a page was left is never answered in the page that comes back
// (src/site/core/page-life.ts), and every request of the site, /play and the companion page, and
// every prompt of the browser, waits through that rule.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { endLife, whileHere } from "../../src/site/core/page-life.ts";
import { WEB_DIR } from "../lib/browser.ts";

describe("whileHere", () => {
  it("gives the answer, or the error, while the page is here", async () => {
    assert.equal(await whileHere(Promise.resolve(7)), 7);
    await assert.rejects(whileHere(Promise.reject(new Error("no"))), /no/);
  });

  it("gives neither once the page was left, and the next question is answered", async () => {
    const came: string[] = [];
    let answer!: (a: string) => void;
    let fail!: (e: Error) => void;
    void whileHere(new Promise<string>((done) => (answer = done))).then((a) => came.push(a));
    void whileHere(new Promise<string>((_, no) => (fail = no))).then(undefined, () => came.push("error"));
    endLife();
    answer("old");
    fail(new Error("old"));
    assert.equal(await whileHere(Promise.resolve("new")), "new");
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(came, []);
  });
});

/** Something a page waits for that is not asked through the rule. */
const outside = (source: string): string[] => source.split("\n").filter((l) => !l.trim().startsWith("//") && /\b(fetch|credentials\.(get|create))\(/.test(l) && !/whileHere\((navigator\.)?(fetch|credentials\.(get|create))\(/.test(l));

describe("every request and prompt of the pages", () => {
  const files = ["site", "play", "companion"].flatMap((d) => readdirSync(join(WEB_DIR, "src", d), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => join(WEB_DIR, "src", d, f)));

  it("waits through whileHere", () => {
    assert.ok(files.length > 50);
    assert.deepEqual(files.flatMap((f) => outside(readFileSync(f, "utf8")).map((l) => `${f}: ${l.trim()}`)), []);
  });

  it("the check sees one that does not", () => {
    assert.equal(outside('  const r = await fetch("/x");').length, 1);
    assert.equal(outside("  c = await navigator.credentials.get({ publicKey });").length, 1);
    assert.equal(outside('  const r = await whileHere(fetch("/x"));').length, 0);
  });
});
