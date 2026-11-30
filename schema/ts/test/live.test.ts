// The live contract (schema/live/v1, ADR 0005 section 4): every example gets its verdict from the
// JSON Schema under Ajv (the validator the player and the phone page use), the action set is
// pinned, and typed literals check the generated TypeScript types (npm run typecheck).
// Example files write a token's secret as `<secret43>`; it is built here at run time.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { Ack } from "../../generated/ts/live-ack.d.ts";
import type { CancelCode } from "../../generated/ts/live-cancel-code.d.ts";
import type { Command } from "../../generated/ts/live-command.d.ts";
import type { ForwardedCommand } from "../../generated/ts/live-command-forwarded.d.ts";
import type { CompanionState } from "../../generated/ts/live-companion-state.d.ts";
import type { ControllerLeft } from "../../generated/ts/live-controller-left.d.ts";
import type { Hello } from "../../generated/ts/live-hello.d.ts";
import type { JoinAnswer } from "../../generated/ts/live-join-answer.d.ts";
import type { JoinRequest } from "../../generated/ts/live-join-request.d.ts";
import type { RiderJoined } from "../../generated/ts/live-rider-joined.d.ts";
import type { RiderState, RiderZone } from "../../generated/ts/live-rider-state.d.ts";
import type { RiderWelcome } from "../../generated/ts/live-welcome-rider.d.ts";
import { problems } from "./live-shape.ts";

const V1 = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "live", "v1");
const SECRET = "Ab3-_xY9".repeat(6).slice(0, 43);
const ACTIONS = ["start", "pause", "resume", "skip", "nudge", "undo_resync"];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): any => JSON.parse(readFileSync(path, "utf8").replaceAll("<secret43>", SECRET));
const jsonFiles = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
const NAMES = readdirSync(V1)
  .filter((n) => n.endsWith(".schema.json"))
  .map((n) => n.slice(0, -".schema.json".length))
  .sort();

function validator(name: string) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  return ajv.compile(load(join(V1, `${name}.schema.json`)));
}

test("the live contract has 33 schemas", () => {
  assert.equal(NAMES.length, 33);
});

for (const name of NAMES) {
  const validate = validator(name);
  for (const kind of ["valid", "invalid"]) {
    const dir = join(V1, "examples", name, kind);
    test(`${name} has a ${kind} example`, () => {
      assert.ok(jsonFiles(dir).length > 0);
    });
    for (const file of jsonFiles(dir)) {
      test(`${kind} ${name} example: ${file}`, () => {
        assert.equal(validate(load(join(dir, file))), kind === "valid");
      });
    }
  }
}

for (const name of NAMES) {
  test(`${name} is closed (the allowlist of live-shape.ts)`, () => {
    assert.deepEqual(problems(load(join(V1, `${name}.schema.json`))), []);
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const OPENINGS: [string, (d: any) => void][] = [
  // The reviewer's mutations A to C of PR #176.
  ["A: a property that accepts anything", (d) => (d.properties.meta = {})],
  ["B: patternProperties", (d) => (d.patternProperties = { "^x": {} })],
  ["C: an object subschema without a type", (d) => (d.properties.extra = { properties: { x: {} } })],
  ["a boolean property schema", (d) => (d.properties.extra = true)],
  ["a described-only property", (d) => (d.properties.extra = { title: "x" })],
  ["unevaluatedProperties", (d) => (d.unevaluatedProperties = false)],
  ["dependentSchemas", (d) => (d.dependentSchemas = { v: {} })],
  ["prefixItems", (d) => (d.properties.extra = { type: "array", maxItems: 1, prefixItems: [{}], items: { type: "null" } })],
  ["additionalProperties true", (d) => (d.additionalProperties = true)],
  ["additionalProperties a schema", (d) => (d.additionalProperties = {})],
  ["an object without additionalProperties", (d) => delete d.additionalProperties],
  ["a nested open object", (d) => (d.properties.extra = { type: "object", properties: { x: { type: "string" } } })],
  ["an untyped anyOf branch", (d) => (d.properties.extra = { anyOf: [{ type: "null" }, {}] })],
  ["allOf", (d) => (d.allOf = [{ type: "object", additionalProperties: false, properties: {} }])],
  ["oneOf", (d) => (d.properties.extra = { oneOf: [{ type: "null" }] })],
  ["a type outside the set", (d) => (d.properties.extra = { type: "number" })],
  ["an array without items", (d) => (d.properties.extra = { type: "array", maxItems: 1 })],
  ["an array of anything", (d) => (d.properties.extra = { type: "array", maxItems: 1, items: {} })],
  ["a remote $ref", (d) => (d.properties.extra = { $ref: "other.schema.json" })],
  ["patternProperties inside a condition", (d) => (d.if = { patternProperties: { "^x": {} } })],
  ["a boolean condition", (d) => (d.not = false)],
  ["a string without maxLength", (d) => (d.properties.extra = { type: "string" })],
  ["a pattern-only string without maxLength", (d) => (d.properties.extra = { type: "string", pattern: "^a+$" })],
];
for (const [label, mutate] of OPENINGS) {
  test(`the closed-shape check refuses ${label}`, () => {
    const doc = load(join(V1, "ack.schema.json"));
    assert.deepEqual(problems(doc), []);
    mutate(doc);
    assert.notDeepEqual(problems(doc), []);
  });
}

// Every wrongly typed value, falsy ones included: a truthiness check would skip them silently.
const WRONG_LISTS: [string, unknown][] = [
  ["an empty object", {}],
  ["an object", { type: "null" }],
  ["null", null],
  ["an empty string", ""],
  ["a string", "x"],
  ["zero", 0],
  ["false", false],
  ["five", 5],
  ["true", true],
];
for (const [label, value] of WRONG_LISTS) {
  test(`the closed-shape check refuses a condition whose anyOf is ${label}`, () => {
    const doc = load(join(V1, "ack.schema.json"));
    assert.deepEqual(problems(doc), []);
    doc.if = { anyOf: value };
    assert.notDeepEqual(problems(doc), []);
  });
  if (typeof value === "object" && value !== null) continue; // an object is right for properties
  test(`the closed-shape check refuses a condition whose properties is ${label}`, () => {
    const doc = load(join(V1, "ack.schema.json"));
    doc.if = { properties: value };
    assert.notDeepEqual(problems(doc), []);
  });
}

// The shape-level keywords, wrongly typed: reported, never skipped (same table in test_live_guards.py).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SHAPE_MUTATIONS: [string, (d: any, v: unknown) => void, boolean][] = [
  ["anyOf on a typed shape", (d, v) => (d.properties.extra = { type: "string", maxLength: 1, anyOf: v }), true],
  [
    "shape properties",
    (d, v) => (d.properties.extra = { type: "object", additionalProperties: false, properties: v }),
    false,
  ],
  ["root $defs", (d, v) => (d.$defs = v), false],
  [
    "root $defs plus a $ref",
    (d, v) => {
      d.$defs = v;
      d.properties.extra = { $ref: "#/$defs/x" };
    },
    false,
  ],
];
for (const [label, mutate, allowObjects] of SHAPE_MUTATIONS) {
  for (const [valueLabel, value] of [...WRONG_LISTS, ["an empty list", []] as [string, unknown]]) {
    const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
    if ((isObject && !allowObjects) || (Array.isArray(value) && !allowObjects)) continue;
    test(`the closed-shape check reports ${label} being ${valueLabel}`, () => {
      const doc = load(join(V1, "ack.schema.json"));
      assert.deepEqual(problems(doc), []);
      mutate(doc, value);
      assert.notDeepEqual(problems(doc), []);
    });
  }
}

// A list-valued root $defs, empty or not (the table above skips arrays): rejected, with or without a
// $ref. The labels are the same text as in test_live_guards.py and each names the check that rejects
// it: "$defs must be an object" alone, or, with a $ref, that and "$ref must name an entry of the
// root's $defs" (a non-object $defs counts as empty), so the $ref cases do not depend on the $defs check.
const LIST_DEFS_CHECK = "$defs must be an object";
const LIST_REF_CHECK = "$ref must name an entry of the root's $defs";
for (const value of [[], [{ type: "null" }]]) {
  for (const withRef of [false, true]) {
    const checks = withRef ? `${LIST_DEFS_CHECK}; ${LIST_REF_CHECK}` : LIST_DEFS_CHECK;
    test(`the closed-shape check reports root $defs list ${JSON.stringify(value)}${withRef ? " plus a $ref" : ""} (${checks})`, () => {
      const doc = load(join(V1, "ack.schema.json"));
      assert.deepEqual(problems(doc), []);
      doc.$defs = value;
      if (withRef) doc.properties.extra = { $ref: "#/$defs/x" };
      // a non-object $defs counts as empty, so the $ref check fires on its own
      const expected = [`#/$defs: ${LIST_DEFS_CHECK}`];
      if (withRef) expected.push(`#/properties/extra: ${LIST_REF_CHECK}`);
      assert.deepEqual([...problems(doc)].sort(), expected.sort());
    });
  }
}

// The labels, in order, pinned in schema/python/tests/test_live_guards.py too: a check dropped
// from one suite fails there.
const OPENING_LABELS = [
  "A: a property that accepts anything",
  "B: patternProperties",
  "C: an object subschema without a type",
  "a boolean property schema",
  "a described-only property",
  "unevaluatedProperties",
  "dependentSchemas",
  "prefixItems",
  "additionalProperties true",
  "additionalProperties a schema",
  "an object without additionalProperties",
  "a nested open object",
  "an untyped anyOf branch",
  "allOf",
  "oneOf",
  "a type outside the set",
  "an array without items",
  "an array of anything",
  "a remote $ref",
  "patternProperties inside a condition",
  "a boolean condition",
  "a string without maxLength",
  "a pattern-only string without maxLength",
];

test("the closed-shape check covers the same 23 openings as the Python suite", () => {
  assert.equal(OPENINGS.length, 23);
  assert.deepEqual(
    OPENINGS.map(([label]) => label),
    OPENING_LABELS,
  );
});

// The length every match of a live pattern has. The patterns use only anchors, literals, classes
// like [A-Za-z0-9_-], {n} counts and (a|b) groups whose branches are as long as each other;
// anything else throws, so a new construct has to be taught here on purpose.
function fixedWidth(pattern: string): number {
  let i = 0;
  const atom = (): number => {
    const c = pattern[i];
    if (c === "[") {
      i = pattern.indexOf("]", i) + 1;
      return 1;
    }
    if (c === "(") {
      i += 1;
      const widths = [sequence()];
      while (pattern[i] === "|") {
        i += 1;
        widths.push(sequence());
      }
      assert.equal(pattern[i], ")", pattern);
      i += 1;
      assert.equal(new Set(widths).size, 1, `a group of unequal branches in ${pattern}`);
      return widths[0];
    }
    assert.match(c, /[A-Za-z0-9_\-]/, `unsupported pattern construct ${c} in ${pattern}`);
    i += 1;
    return 1;
  };
  const sequence = (): number => {
    let width = 0;
    while (i < pattern.length && pattern[i] !== "|" && pattern[i] !== ")") {
      if (pattern[i] === "^" || pattern[i] === "$") {
        i += 1;
        continue;
      }
      const one = atom();
      const count = /^\{(\d+)\}/.exec(pattern.slice(i));
      if (count) i += count[0].length;
      width += one * (count ? Number(count[1]) : 1);
    }
    return width;
  };
  const width = sequence();
  assert.equal(i, pattern.length, pattern);
  return width;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function* patterned(node: any, where = ""): Generator<[string, any]> {
  if (Array.isArray(node)) {
    for (const [k, v] of node.entries()) yield* patterned(v, `${where}/${k}`);
  } else if (node !== null && typeof node === "object") {
    if (typeof node.pattern === "string") yield [where, node];
    for (const [k, v] of Object.entries(node)) yield* patterned(v, `${where}/${k}`);
  }
}

test("maxLength equals the length a fixed-length pattern gives", () => {
  let checked = 0;
  for (const name of NAMES) {
    for (const [where, node] of patterned(load(join(V1, `${name}.schema.json`)))) {
      assert.equal(node.maxLength, fixedWidth(node.pattern), `${name} ${where}`);
      checked += 1;
    }
  }
  // The Python suite pins the same count.
  assert.equal(checked, 23);
});

test("fixedWidth reads the live pattern forms", () => {
  assert.equal(fixedWidth("^[A-Za-z0-9_-]{22}$"), 22);
  assert.equal(fixedWidth("^cbp_(hst|ctl|rdr)_[A-Za-z0-9_-]{43}$"), 51);
  assert.equal(fixedWidth("^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$"), 9);
});

// The error set of each route, pinned in full (schema/python/tests/test_live_guards.py too).
const ROUTE_ERRORS: Record<string, string[]> = {
  "POST /api/live/sessions": [
    "body_too_large",
    "invalid_token",
    "token_unknown",
    "token_expired",
    "token_revoked",
    "sessions_full",
    "too_many_requests",
    "internal_error",
  ],
  "POST /api/live/controller": ["invalid_request", "body_too_large", "cannot_control", "internal_error"],
  "POST /api/live/control": ["invalid_request", "body_too_large", "invalid_code", "controllers_full", "too_many_requests", "internal_error"],
  "POST /api/live/join": ["invalid_request", "body_too_large", "cannot_join", "too_many_requests", "internal_error"],
};

// What reaches a rider and what a rider sends, pinned in full (ADR 0007 section 6; the Python
// suite pins the same table and also checks the word lists).
const TO_RIDER = [
  "ended ended.schema.json server>host,controller,rider",
  "host_status host-status.schema.json server>controller,rider",
  "rider_state rider-state.schema.json host>rider",
  "welcome welcome-rider.schema.json server>rider",
];

test("exactly four messages reach a rider, and a rider sends hello only, to the server", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messages: any[] = load(join(V1, "routing.json")).messages;
  const line = (m: { type: string; schema: string; from: string[]; to: string[] }) =>
    `${m.type} ${m.schema} ${m.from.join(",")}>${m.to.join(",")}`;
  assert.deepEqual(messages.filter((m) => m.to.includes("rider")).map(line).sort(), TO_RIDER);
  assert.deepEqual(messages.filter((m) => m.from.includes("rider")).map(line), ["hello hello.schema.json host,controller,rider>server"]);
  assert.deepEqual(load(join(V1, "welcome.schema.json")).properties.role.enum, ["host", "controller"]);
  assert.deepEqual(load(join(V1, "join-request.schema.json")).required.sort(), ["nickname", "session"]);
  assert.deepEqual(Object.keys(load(join(V1, "join-request.schema.json")).properties).sort(), ["nickname", "session"]);
});

test("each route's error set in routing.json is pinned, and is inside the error enum", () => {
  const routing = load(join(V1, "routing.json"));
  const codes: string[] = load(join(V1, "error.schema.json")).properties.error.enum;
  const byRoute: Record<string, string[]> = {};
  for (const r of routing.http) byRoute[r.route] = [...r.errors].sort();
  assert.deepEqual(
    byRoute,
    Object.fromEntries(Object.entries(ROUTE_ERRORS).map(([k, v]) => [k, [...v].sort()])),
  );
  for (const errors of Object.values(byRoute)) for (const e of errors) assert.ok(codes.includes(e), e);
});

test("the command actions are exactly the ADR 0005 table, nudge exactly ±5000 ms", () => {
  for (const name of ["command", "command-forwarded"]) {
    const props = load(join(V1, `${name}.schema.json`)).properties;
    assert.deepEqual(props.action.enum, ACTIONS);
    assert.deepEqual(props.deltaMs.enum, [5000, -5000]);
  }
  assert.deepEqual(load(join(V1, "companion-state.schema.json")).properties.allowed.items.enum, ACTIONS);
  assert.equal("slot" in load(join(V1, "command.schema.json")).properties, false);
});

test("literals of the generated types are valid messages", () => {
  const run = "Q2xhc3NSdW4tMDAwMDAwMQ";
  const id = "dGFwLTAwMDAwMDAwMDAwMQ";
  const hello: Hello = { v: 1, type: "hello", token: `cbp_ctl_${SECRET}` };
  const command: Command = { v: 1, type: "command", id, run, basis: 7, action: "nudge", deltaMs: -5000 };
  const forwarded: ForwardedCommand = { ...command, slot: 2 };
  const ack: Ack = { v: 1, type: "ack", id, result: "refused", reason: "would_stop_following" };
  const state: CompanionState = {
    v: 1,
    type: "companion_state",
    run,
    seq: 7,
    status: "paused",
    classMs: 1000,
    lengthMs: 60000,
    classRemainingMs: 59000,
    now: { index: 0, zone: { number: 1, name: "Easy" }, cue: "", remainingMs: 59000 },
    next: [],
    nextSong: null,
    link: { mode: "manual", state: "manual", canUndo: false, announcement: null },
    allowed: ["resume", "nudge"],
  };
  // @ts-expect-error The phone's command has no slot: the server stamps it.
  const withSlot: Command = { ...command, slot: 1 };
  // @ts-expect-error No action outside the ADR 0005 table.
  const previous: Command = { ...command, action: "previous" };
  // @ts-expect-error nudge moves exactly ±5000 ms.
  const far: Command = { ...command, deltaMs: 10000 };
  assert.equal(validator("hello")(hello), true);
  assert.equal(validator("command")(command), true);
  assert.equal(validator("command-forwarded")(forwarded), true);
  assert.equal(validator("ack")(ack), true);
  assert.equal(validator("companion-state")(state), true);
  assert.equal(validator("command")(withSlot), false);
  assert.equal(validator("command")(previous), false);
  assert.equal(validator("command")(far), false);
});

test("literals of the generated controller_left and cancel_code types are valid messages", () => {
  const left: ControllerLeft = { v: 1, type: "controller_left", slot: 1, via: "sign_in", reason: "session_ended" };
  const free: ControllerLeft = { v: 1, type: "controller_left", slot: 2, reason: "free" };
  const cancel: CancelCode = { v: 1, type: "cancel_code" };
  // @ts-expect-error controller_left always says why.
  const noReason: ControllerLeft = { v: 1, type: "controller_left", slot: 1, via: "code" };
  // @ts-expect-error cancel_code holds nothing.
  const withCode: CancelCode = { ...cancel, code: "BCDF-GHJK" };
  assert.equal(validator("controller-left")(left), true);
  assert.equal(validator("controller-left")(free), true);
  assert.equal(validator("cancel-code")(cancel), true);
  assert.equal(validator("controller-left")(noReason), false);
  assert.equal(validator("cancel-code")(withCode), false);
  // The schema, not the generated type, holds the via rule: none with `free`, one with the rest.
  assert.equal(validator("controller-left")({ ...free, via: "code" }), false);
  assert.equal(validator("controller-left")({ v: 1, type: "controller_left", slot: 1, reason: "session_ended" }), false);
});

test("literals of the generated rider types are valid messages", () => {
  const zone: RiderZone = { number: 4, name: "Threshold", effort: { ftpPct: [91, 105], hrmaxPct: null, rpe: [7, 8] } };
  const welcome: RiderWelcome = { v: 1, type: "welcome", role: "rider", hostConnected: false };
  const join: JoinRequest = { session: "BCDF-GHJK", nickname: "Sam" };
  const answer: JoinAnswer = { riderToken: `cbp_rdr_${SECRET}` };
  const state: RiderState = {
    v: 1,
    type: "rider_state",
    run: "Q2xhc3NSdW4tMDAwMDAwMQ",
    seq: 0,
    status: "running",
    classMs: 1000,
    lengthMs: 60000,
    classRemainingMs: 59000,
    now: { index: 0, zone, position: null, test: { kind: "ftp", minutes: 20 }, remainingMs: 59000 },
    next: [{ startMs: 60000, lengthMs: 1000, zone, position: "standing" }],
  };
  const joined: RiderJoined = { v: 1, type: "rider_joined", rider: "UmlkZXIwMDE", nickname: "Sam" };
  // @ts-expect-error A rider's welcome is never a host's or a controller's.
  const asHost: RiderWelcome = { ...welcome, role: "host" };
  // @ts-expect-error The join body has no field for the rider's FTP.
  const withFtp: JoinRequest = { ...join, ftp: 250 };
  // @ts-expect-error rider_state carries no cue.
  const withCue: RiderState = { ...state, now: { ...state.now, cue: "" } };
  assert.equal(validator("welcome-rider")(welcome), true);
  assert.equal(validator("join-request")(join), true);
  assert.equal(validator("join-answer")(answer), true);
  assert.equal(validator("rider-state")(state), true);
  assert.equal(validator("rider-joined")(joined), true);
  assert.equal(validator("welcome-rider")(asHost), false);
  assert.equal(validator("join-request")(withFtp), false);
  assert.equal(validator("rider-state")(withCue), false);
});

test("a duplicate ack always has a null reason", () => {
  // No valid example: the iOS XCTests replay every routed message's valid examples (a lane
  // outside schema/), so this is pinned here instead, from the applied example.
  const ack = load(join(V1, "examples", "ack", "valid", "applied.json"));
  assert.equal(validator("ack")({ ...ack, result: "duplicate", reason: null }), true);
  assert.equal(validator("ack")({ ...ack, result: "duplicate", reason: "stale" }), false);
});
