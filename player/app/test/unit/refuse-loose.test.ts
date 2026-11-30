// The runtime guard's refusal (refuse-loose.ts) never throws out of the Electron listener that calls
// it, and every throw still ends with the renderer closed, or the application ended (#156 review, N-2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuse, refuseLoose } from "../../src/main/refuse-loose.ts";
import type { RefusableRenderer, RefuseDeps } from "../../src/main/refuse-loose.ts";
import { REPORTED_KEYS, secureWebPreferences } from "../../src/main/web-preferences.ts";

const PRELOAD = "/app/dist/preload.cjs";
const want = secureWebPreferences(PRELOAD) as unknown as Record<string, unknown>;
const REPORTED = Object.fromEntries(REPORTED_KEYS.map((k) => [k, want[k]]));
const SESSION = { getPreloadScripts: (): unknown[] => [], isSpellCheckerEnabled: (): boolean => false };
// A URL and a secret in every thrown message and in the preload path: neither may reach the report.
const LEAK_URL = "https://leak.example/cb?token=s3cret-value";
const boom = (): never => {
  throw new Error(`native call failed at ${LEAK_URL}`);
};

interface Rig {
  readonly contents: RefusableRenderer;
  readonly deps: RefuseDeps;
  readonly calls: string[];
}

/** A renderer and its deps; `loose` makes it lose the sandbox, `throws` names the calls that throw. */
function rig(
  opts: { loose?: boolean; destroyed?: boolean; preload?: string; throws?: readonly ("isDestroyed" | "close" | "report" | "fatal")[] } = {},
): Rig {
  const calls: string[] = [];
  const throws = new Set(opts.throws ?? []);
  const call = <T>(name: "isDestroyed" | "close" | "report" | "fatal", value: T): T => {
    calls.push(name);
    if (throws.has(name)) boom();
    return value;
  };
  const contents: RefusableRenderer = {
    session: SESSION,
    getLastWebPreferences: () => (opts.loose === true ? { ...REPORTED, sandbox: false } : REPORTED),
    _getPreloadScript: () => ({ type: "frame", filePath: opts.preload ?? PRELOAD }),
    isDestroyed: () => call("isDestroyed", opts.destroyed === true),
    close: () => call("close", undefined),
  };
  const deps: RefuseDeps = {
    defaultSession: () => SESSION,
    preloads: [PRELOAD],
    report: (m) => {
      call("report", undefined);
      calls.push(`message:${m}`);
    },
    fatal: () => call("fatal", undefined),
  };
  return { contents, deps, calls };
}

test("a hardened renderer is left alone, a destroyed one untouched (controls)", () => {
  const ok = rig();
  refuseLoose(ok.contents, ok.deps);
  assert.deepEqual(ok.calls, ["isDestroyed"]);
  const gone = rig({ loose: true, destroyed: true });
  refuseLoose(gone.contents, gone.deps);
  assert.deepEqual(gone.calls, ["isDestroyed"]);
});

test("a loose renderer is reported by name and closed", () => {
  const r = rig({ loose: true });
  refuseLoose(r.contents, r.deps);
  assert.deepEqual(r.calls, ["isDestroyed", "report", "message:Refused a renderer that is not hardened (sandbox).", "close"]);
});

test("isDestroyed() that throws refuses even a hardened renderer", () => {
  const r = rig({ throws: ["isDestroyed"] });
  assert.doesNotThrow(() => refuseLoose(r.contents, r.deps));
  assert.deepEqual(r.calls, ["isDestroyed", "report", "message:Refused a renderer that is not hardened (unreadable).", "close"]);
});

test("a report that throws still closes the renderer", () => {
  const r = rig({ loose: true, throws: ["report"] });
  assert.doesNotThrow(() => refuseLoose(r.contents, r.deps));
  assert.deepEqual(r.calls.filter((c) => !c.startsWith("message:")), ["isDestroyed", "report", "close"]);
});

test("close() that throws ends the application", () => {
  const r = rig({ loose: true, throws: ["close"] });
  assert.doesNotThrow(() => refuseLoose(r.contents, r.deps));
  assert.deepEqual(r.calls.filter((c) => !c.startsWith("message:")), ["isDestroyed", "report", "close", "fatal"]);
});

test("every call throwing: nothing escapes, and close then fatal were both tried", () => {
  const all = ["isDestroyed", "close", "report", "fatal"] as const;
  const r = rig({ loose: true, throws: all });
  assert.doesNotThrow(() => refuseLoose(r.contents, r.deps));
  assert.deepEqual(r.calls.filter((c) => !c.startsWith("message:")), ["isDestroyed", "report", "close", "fatal"]);
});

test("refuse() for a named reason closes, and falls back to fatal, without throwing", () => {
  const ok = rig();
  refuse(ok.contents, ["guards"], ok.deps);
  assert.deepEqual(ok.calls, ["report", "message:Refused a renderer that is not hardened (guards).", "close"]);
  const stuck = rig({ throws: ["report", "close", "fatal"] });
  assert.doesNotThrow(() => refuse(stuck.contents, ["guards"], stuck.deps));
  assert.deepEqual(stuck.calls, ["report", "close", "fatal"]);
});

/** Refused: close() returned, or, when it threw, fatal was called. Never left open. */
function refused(calls: readonly string[], throws: ReadonlySet<string>): boolean {
  const closed = calls.includes("close") && !throws.has("close");
  return closed || calls.includes("fatal");
}

test("#1069: each step throwing in turn, the renderer still ends refused and nothing escapes", () => {
  // report and close are reached only once a renderer is refused, so they throw on a loose one;
  // isDestroyed() throws on a hardened one too, and that alone refuses it.
  const cases = [
    ["isDestroyed", false],
    ["isDestroyed", true],
    ["report", true],
    ["close", true],
  ] as const;
  for (const [step, loose] of cases) {
    const r = rig({ loose, throws: [step] });
    assert.doesNotThrow(() => refuseLoose(r.contents, r.deps), `${step}, loose=${loose}`);
    const label = `${step}, loose=${loose}: ${r.calls.join(" ")}`;
    assert.ok(refused(r.calls, new Set([step])), label);
    // close() was attempted, and fatal called only when close() itself threw.
    assert.ok(r.calls.includes("close"), label);
    assert.equal(r.calls.includes("fatal"), step === "close", label);
  }
});

test("#1069: the report names reasons only, never a URL, a path or a thrown message", () => {
  const cases = [
    rig({ preload: LEAK_URL }),
    rig({ loose: true, throws: ["isDestroyed"] }),
    rig({ loose: true, preload: LEAK_URL, throws: ["close"] }),
  ];
  for (const r of cases) {
    refuseLoose(r.contents, r.deps);
    const messages = r.calls.filter((c) => c.startsWith("message:"));
    assert.equal(messages.length, 1, r.calls.join(" "));
    assert.match(messages[0] ?? "", /^message:Refused a renderer that is not hardened \([a-z]+(, [a-zA-Z]+)*\)\.$/);
    assert.doesNotMatch(messages[0] ?? "", /leak\.example|s3cret|https?:|\//);
  }
});
