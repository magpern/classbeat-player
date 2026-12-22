// The answers that give a paired device its account (schema/pairing-api/v1): every example gets
// its verdict from the JSON Schema, both answers carry the account's stable id with one
// definition, and typed literals check the generated TypeScript types (npm run typecheck).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { OwnDeviceAnswer } from "../../generated/ts/pairing-api-device.d.ts";
import type { PairingTokenAnswer } from "../../generated/ts/pairing-api-token.d.ts";

const API = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "pairing-api", "v1");
const NAMES = ["device", "token"];
const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): any => JSON.parse(readFileSync(path, "utf8"));
const names = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
const schema = (name: string) => load(join(API, `${name}.schema.json`));
const validator = (name: string) => new Ajv2020({ allErrors: true, strict: false }).compile(schema(name));

test("every pairing schema is listed", () => {
  assert.deepEqual(names(API).map((n) => n.slice(0, -".schema.json".length)), NAMES);
});

for (const name of NAMES) {
  const validate = validator(name);
  for (const kind of ["valid", "invalid"]) {
    const dir = join(API, "examples", name, kind);
    test(`${name} has a ${kind} example`, () => {
      assert.ok(names(dir).length > 0);
    });
    for (const file of names(dir)) {
      test(`${kind} ${name} example: ${file}`, () => {
        assert.equal(validate(load(join(dir, file))), kind === "valid");
      });
    }
  }
  test(`the ${name} answer refuses a malformed account id`, () => {
    const doc = load(join(API, "examples", name, "valid", "with-account-id.json"));
    for (const bad of [[], ACCOUNT_ID.replaceAll("-", ""), ` ${ACCOUNT_ID}`, `${ACCOUNT_ID}\n`, "00000000-0000-0000-0000-000000000000"]) {
      assert.equal(validate({ ...doc, account_id: bad }), false, JSON.stringify(bad));
    }
  });
}

test("both answers define the account id alike", () => {
  assert.deepEqual(schema("device").properties.account_id, schema("token").properties.account_id);
});

test("literals of the generated types are valid answers, and the account id is required", () => {
  const token: PairingTokenAnswer = { device_token: `cbp_dev_${"A".repeat(43)}`, email: null, account_id: ACCOUNT_ID };
  const own = { name: "Studio PC", platform: "linux", version: "1.0.0", paired_at: "2026-11-01T10:00:00+00:00" };
  const device: OwnDeviceAnswer = { device: own, account_id: ACCOUNT_ID };
  // @ts-expect-error The generated type requires the account id.
  const olderToken: PairingTokenAnswer = { device_token: token.device_token, email: null };
  // @ts-expect-error The generated type requires the account id.
  const olderDevice: OwnDeviceAnswer = { device: own };
  assert.equal(validator("token")(token), true);
  assert.equal(validator("device")(device), true);
  assert.equal(validator("token")(olderToken), false);
  assert.equal(validator("device")(olderDevice), false);
});
