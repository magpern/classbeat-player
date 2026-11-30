// The one resend after a busy answer (ADR 0002, section 10; issue #1038), on the fake backend, for
// each of the three requests that may meet one: the link completion, the signed passkey answer and
// the passkey addition. A 429 or a 503 with `Retry-After` of at most 1 second is waited for and
// sent once more with the same body, the waiting text staying; a longer wait, or none, is shown.
// And a busy or rate-limited passkey sign-in ends no session (#431 N3).
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { launchOffline, openSite } from "../lib/site-fake.ts";
import type { FakeSite, Reply, Script } from "../lib/site-fake.ts";
import { LINK_TOKEN, PASSKEY_OPTIONS } from "../lib/site-states.ts";
import { NEW_PASSKEY, PASSKEYS_LISTED, REG_OPTIONS } from "../lib/site-account-states.ts";

const CLASSES: Script = { "GET classes": { status: 200, body: { classes: [], next: null } } };
const busy429 = (wait: string | null): Reply => ({ status: 429, body: { error: "too_many_requests" }, ...(wait === null ? {} : { headers: { "Retry-After": wait } }) });
const busy503 = (wait: string | null): Reply => ({ status: 503, body: { error: "unavailable" }, ...(wait === null ? {} : { headers: { "Retry-After": wait } }) });

interface Flow {
  readonly name: string;
  readonly path: string;
  /** Every answer the flow needs but the one under test. */
  readonly script: Script;
  readonly route: string;
  readonly ok: Reply;
  /** A selector that is on the page once the flow has succeeded. */
  readonly done: string;
  /** The waiting line the flow shows while its request is under way. */
  readonly waiting: string;
  readonly clock?: "day";
  readonly start: (page: Page) => Promise<void>;
}

const press = (page: Page, name: string): Promise<void> => page.getByRole("button", { name, exact: true }).first().click();

const FLOWS: readonly Flow[] = [
  {
    name: "link completion",
    path: `/sign-in#${LINK_TOKEN}`,
    script: CLASSES,
    route: "POST sign-in/complete",
    ok: { status: 200, body: { status: "signed_in" } },
    done: "nav .a.cur",
    waiting: "Signing you in…",
    start: (page) => press(page, "Sign in"),
  },
  {
    name: "passkey sign-in",
    path: "/sign-in",
    script: { ...CLASSES, "POST sign-in/passkey/options": { status: 200, body: PASSKEY_OPTIONS } },
    route: "POST sign-in/passkey",
    ok: { status: 200, body: { status: "signed_in" } },
    done: "nav .a.cur",
    waiting: "Waiting for your passkey. Follow the prompt from your browser or device.",
    start: (page) => press(page, "Sign in with a passkey"),
  },
  {
    name: "passkey addition",
    path: "/account/passkeys",
    script: { ...PASSKEYS_LISTED, "POST passkeys/options": { status: 200, body: REG_OPTIONS } },
    route: "POST passkeys",
    ok: { status: 201, body: NEW_PASSKEY },
    done: ".note",
    waiting: "Waiting for your passkey. Follow the prompt from your browser or device.",
    clock: "day",
    start: async (page) => {
      await page.waitForSelector(".ac-item");
      await press(page, "Add a passkey");
      await page.fill("input[name=name]", "Tablet");
      await press(page, "Add passkey");
    },
  },
];

let browser: Browser;
before(async () => {
  browser = await launchOffline();
});
after(async () => {
  await browser.close();
});

const sentTo = (site: FakeSite, route: string) => site.api.filter((a) => a.route === route);

async function run(f: Flow, answers: readonly Reply[]): Promise<FakeSite> {
  const site = await openSite(browser, f.path, { width: 390, height: 844, script: { ...f.script, [f.route]: answers }, clock: f.clock });
  await f.start(site.page);
  return site;
}

/** Waits until `route` has been sent `n` times (the fake records each request as it comes). */
async function sent(site: FakeSite, route: string, n: number): Promise<void> {
  for (let i = 0; i < 200 && sentTo(site, route).length < n; i++) await site.page.waitForTimeout(25);
  assert.ok(sentTo(site, route).length >= n, `${route} sent ${sentTo(site, route).length} times, not ${n}`);
}

for (const f of FLOWS) {
  describe(`${f.name}: one resend after a busy answer`, () => {
    for (const [label, first] of [["429", busy429("1")], ["503", busy503("1")]] as const) {
      it(`a ${label} with Retry-After: 1 waits, keeps the waiting text, resends the same body once and shows its answer`, async () => {
        const site = await run(f, [first, f.ok]);
        await sent(site, f.route, 1);
        // In the wait: the same waiting line as before the answer, and nothing sent yet.
        await site.page.waitForTimeout(400);
        assert.equal(sentTo(site, f.route).length, 1, "resent before Retry-After");
        assert.equal((await site.page.innerText(".status")).trim(), f.waiting);
        assert.equal(await site.page.locator(".plate").count(), 0, "a plate in the wait");
        await site.page.waitForSelector(f.done, { timeout: 5000 });
        const [a, b] = sentTo(site, f.route);
        assert.equal(sentTo(site, f.route).length, 2);
        assert.ok(a.body !== null && a.body.length > 0);
        assert.equal(b.body, a.body, "the same body");
        // 900, not 1000: the page's timer and the fake's clock are not the same clock (a fixed date installs Playwright's).
        assert.ok(b.at - a.at >= 900, `resent after ${b.at - a.at} ms, not after Retry-After`);
        await site.context.close();
      });
    }

    it("resends once only, then shows the answer", async () => {
      const site = await run(f, [busy429("1"), busy503("1"), f.ok]);
      await site.page.waitForSelector(".plate", { timeout: 5000 });
      // A second resend would come one second after the second answer.
      await site.page.waitForTimeout(1600);
      assert.equal(sentTo(site, f.route).length, 2);
      assert.equal(await site.page.locator(f.done).count(), 0);
      await site.context.close();
    });

    it("resends nothing for a longer wait or none", async () => {
      for (const first of [busy429("2"), busy429(null), busy503("2"), busy503(null), busy503("soon")]) {
        const site = await run(f, [first, f.ok]);
        await site.page.waitForSelector(".plate", { timeout: 5000 });
        await site.page.waitForTimeout(1300);
        assert.equal(sentTo(site, f.route).length, 1, JSON.stringify(first));
        await site.context.close();
      }
    });
  });
}

describe("a busy or rate-limited passkey sign-in ends no session (#431 N3)", () => {
  const f = FLOWS[1];
  const options = "POST sign-in/passkey/options";
  const LIMIT = /^Too many sign-in requests/;
  const FAULT = /^That did not work, and it was not your doing/;
  const cases: readonly { readonly name: string; readonly script: Script; readonly sent: readonly string[]; readonly head: RegExp }[] = [
    { name: "busy twice", script: { [f.route]: [busy429("1"), busy429("1")] }, sent: [options, f.route, f.route], head: LIMIT },
    { name: "503 busy twice", script: { [f.route]: [busy503("1"), busy503("1")] }, sent: [options, f.route, f.route], head: FAULT },
    { name: "the failed sign-ins' limit", script: { [f.route]: busy429("420") }, sent: [options, f.route], head: LIMIT },
    { name: "a limit with no wait", script: { [f.route]: busy429(null) }, sent: [options, f.route], head: LIMIT },
    { name: "the options' limit", script: { [options]: busy429("300") }, sent: [options], head: LIMIT },
  ];
  for (const c of cases) {
    it(`${c.name}: the page sends nothing else, stays on sign-in and shows its plate`, async () => {
      const site = await openSite(browser, f.path, { width: 390, height: 844, script: { ...f.script, ...c.script } });
      await f.start(site.page);
      await site.page.waitForSelector(".plate", { timeout: 5000 });
      await site.page.waitForTimeout(500);
      // An allowlist: a sign-out, a session ended or anything else sent after the answer fails it.
      assert.deepEqual(site.api.map((a) => a.route), c.sent);
      assert.equal(new URL(site.page.url()).pathname, "/sign-in");
      assert.match(await site.page.innerText(".plate"), c.head);
      assert.equal(await site.page.locator("nav .a.cur").count(), 0, "shown as signed in");
      await site.context.close();
    });
  }
});
