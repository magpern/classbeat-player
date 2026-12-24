// A published `source_class_id` holds no control character (Unicode category Cc), the rule the
// backend has for a path. Twin of python/tests/test_class_key.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPublication } from "../src/index.ts";

const V1 = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "class-format", "v1");
const load = (name: string) => JSON.parse(readFileSync(join(V1, name), "utf8"));
const classSchema = load("class.schema.json");
const publicationSchema = load("publication.schema.json");

const first256 = Array.from({ length: 256 }, (_, c) => String.fromCodePoint(c));
const controls = first256.filter((c) => /\p{Cc}/u.test(c));
const others = [...first256.filter((c) => !/\p{Cc}/u.test(c)), "\u200b", "\u2028", "\u2029", "\ufeff", "\u{1f6b4}"];
const placed = (c: string) => [c, `${c}key`, `ke${c}y`, `key${c}`];

for (const mode of ["strict", "reader"] as const) {
  test(`a class key is refused for each control character and for no other: ${mode}`, () => {
    const found = (key: string) =>
      checkPublication(classSchema, publicationSchema, { source_class_id: key, publication_number: 1, removed: true }, mode).map((v) => v.join(" "));
    assert.equal(controls.length, 65);
    for (const key of controls.flatMap(placed)) assert.ok(found(key).includes("schema /source_class_id"), JSON.stringify(key));
    for (const key of others.flatMap(placed)) assert.deepEqual(found(key), [], JSON.stringify(key));
  });
}
