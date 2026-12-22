// The account's stable id (#1136; schema/pairing-api/v1; ADR 0002, section 6) in the pure pairing
// rules: read exactly as the contract has it, kept with the token, and never in what the window gets.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { INITIAL, step } from "../../src/core/pairing/machine.ts";
import type { PairingState } from "../../src/core/pairing/machine.ts";
import { accountIdOf, parseDeviceAnswer, parsePollAnswer } from "../../src/core/pairing/protocol.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import { parseRecord, recordText } from "../../src/core/pairing/record.ts";
import type { PairingRecord } from "../../src/core/pairing/record.ts";
import { pairingView } from "../../src/core/pairing/view.ts";
import { ANN_ID, BOB_ID, newToken, ORIGIN } from "./pairing-tokens.ts";

const http = (body: unknown): HttpAnswer => ({ kind: "http", status: 200, body, retryAfterS: null });
/** Not of the contract's form: each is an unknown account, and never spoils the answer. */
const MALFORMED: readonly unknown[] = [undefined, null, "", 7, true, {}, [ANN_ID], "ann@example.test", ANN_ID.toUpperCase(), ` ${ANN_ID}`, `${ANN_ID}\n`, `${ANN_ID}0`, ANN_ID.replaceAll("-", ""), "0b7e4c52-9a1d-1f3e-8c60-2d5a7b91e4f0", "0b7e4c52-9a1d-4f3e-7c60-2d5a7b91e4f0"];

test("the id is read exactly as the contract's own examples have it", () => {
  const root = new URL("../../../../schema/pairing-api/v1/examples/", import.meta.url);
  const idIn = (path: string): unknown => (JSON.parse(readFileSync(new URL(path, root), "utf8")) as { account_id?: unknown }).account_id;
  for (const kind of ["token", "device"]) {
    assert.equal(accountIdOf(idIn(`${kind}/valid/with-account-id.json`)), idIn(`${kind}/valid/with-account-id.json`));
    const bad = readdirSync(new URL(`${kind}/invalid/`, root)).filter((n) => n.startsWith("account-id-"));
    assert.ok(bad.length >= 7, kind);
    for (const n of bad) assert.equal(accountIdOf(idIn(`${kind}/invalid/${n}`)), null, n);
  }
});

test("a missing or malformed id leaves the rest of the answer as it is: paired, with the email and the name", () => {
  const token = newToken("dev");
  for (const account_id of MALFORMED) {
    assert.deepEqual(parsePollAnswer(http({ device_token: token, email: "ann@example.test", account_id })), { kind: "ok", token, email: "ann@example.test", accountId: null }, JSON.stringify(account_id));
    assert.deepEqual(parseDeviceAnswer(http({ device: { name: "Studio" }, account_id })), { kind: "ok", name: "Studio", accountId: null });
    // Never taken from anywhere else in the answer.
    assert.deepEqual(parseDeviceAnswer(http({ device: { name: "Studio", account_id: ANN_ID }, account_id })), { kind: "ok", name: "Studio", accountId: null });
  }
  assert.deepEqual(parsePollAnswer(http({ device_token: token, email: null, account_id: ANN_ID })), { kind: "ok", token, email: null, accountId: ANN_ID });
  assert.deepEqual(parseDeviceAnswer(http({ device: { name: "\u0000" }, account_id: ANN_ID })), { kind: "ok", name: null, accountId: ANN_ID }, "nor does a bad name spoil the id");
});

test("record: the id is kept with the token; a record without one, or with a malformed one, keeps the pairing", () => {
  const r: PairingRecord = { origin: ORIGIN, token: newToken("dev"), email: "ann@example.test", accountId: ANN_ID };
  assert.deepEqual(parseRecord(recordText(r), false), r);
  const old = { v: 1, origin: ORIGIN, token: r.token, email: r.email };
  assert.equal(recordText({ ...r, accountId: null }), JSON.stringify(old), "as an older version wrote it");
  for (const account_id of MALFORMED) assert.deepEqual(parseRecord(JSON.stringify({ ...old, account_id }), false), { ...r, accountId: null });
});

const paired = (accountId: string | null): Extract<PairingState, { kind: "paired" }> => ({ kind: "paired", attempt: 1, record: { origin: ORIGIN, token: newToken("dev"), email: "ann@example.test", accountId }, deviceName: null, expired: false });
const answered = (s: PairingState, accountId: string | null) => step(s, { type: "checked", attempt: 1, answer: { kind: "ok", name: "Studio", accountId } }, 0);

test("a pairing without an id takes it from the device check, once it is in the keychain", () => {
  const s = paired(null);
  const asked = answered(s, ANN_ID);
  const record = { ...s.record, accountId: ANN_ID };
  assert.deepEqual(asked.effects, [{ do: "save_id", attempt: 1, record, replaced: false }]);
  assert.equal(asked.state.kind === "paired" && asked.state.record.accountId, null, "not before it is kept");
  const kept = step(asked.state, { type: "id_saved", attempt: 1, record, ok: true }, 0);
  assert.deepEqual(kept, { state: { ...s, deviceName: "Studio", record }, effects: [{ do: "identified" }] });
  assert.deepEqual(step(asked.state, { type: "id_saved", attempt: 1, record, ok: false }, 0), { state: asked.state, effects: [] }, "not kept: still unknown");
  assert.deepEqual(step(asked.state, { type: "id_saved", attempt: 2, record, ok: true }, 0).effects, [], "another pairing's");
  assert.deepEqual(step(INITIAL, { type: "id_saved", attempt: 0, record, ok: true }, 0), { state: INITIAL, effects: [] });
});

test("an id once known stays: an answer without one, or with the same one, changes nothing", () => {
  const s = paired(ANN_ID);
  for (const id of [null, ANN_ID]) assert.deepEqual(answered(s, id), { state: { ...s, deviceName: "Studio" }, effects: [] });
});

test("another id for the same token: the account is unknown until the new one is kept, and everything stored goes", () => {
  const s = paired(ANN_ID);
  const out = answered(s, BOB_ID);
  assert.equal(out.state.kind === "paired" && out.state.record.accountId, null);
  assert.deepEqual(out.effects, [{ do: "save_id", attempt: 1, record: { ...s.record, accountId: BOB_ID }, replaced: true }]);
});

test("the id is never in what the window gets", () => {
  assert.ok(!JSON.stringify(pairingView(paired(ANN_ID), 0)).includes(ANN_ID));
});
