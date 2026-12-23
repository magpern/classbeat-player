// The iOS app's class cache and sync (issue #1133, ADR 0016 sections 3 and 4), what its XCTests cannot
// hold by themselves: the examples they replay are the schema's own, a class's file is written in one place
// and in one way, and a screen that goes stops its sync and its pairing.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { hitsWhen, iosText, swiftFiles } from "./ios-sources.ts";

const SCHEMA = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "schema");
const posix = (path: string): string => path.split(sep).join("/");
const at = (path: string): string => join(...path.split("/"));
const json = (...path: string[]): unknown => JSON.parse(readFileSync(join(SCHEMA, ...path), "utf8"));
const files = (...path: string[]): string[] => readdirSync(join(SCHEMA, ...path)).filter((f) => f.endsWith(".json")).sort();

/** The rows of one table of ClassExamples.swift, each read whole. */
function rows(table: string, row: RegExp): string[][] {
  const text = iosText(at("ios/App/AppTests/ClassExamples.swift"));
  const from = text.indexOf(`static let ${table}:`);
  assert.ok(from >= 0, table);
  return text
    .slice(from, text.indexOf("\n    ]\n", from))
    .split("\n")
    .slice(1)
    .map((l) => {
      const m = row.exec(l);
      assert.ok(m, `not a row: ${l.slice(0, 60)}`);
      return m.slice(1);
    });
}

test("the documents the XCTests hash are the schema's published examples, with their own hashes", () => {
  const dir = ["class-format", "v1", "examples", "publications", "valid"];
  const expected = files(...dir)
    .map((f) => ({ name: f, ...(json(...dir, f) as { content_hash?: string; document?: unknown }) }))
    .filter((p) => p.document !== undefined)
    .map((p) => ({ name: p.name, hash: p.content_hash, document: p.document }));
  assert.ok(expected.length > 1);
  const swift = rows("documents", /^ {8}\("([^"]+)", "([^"]+)", #"(.*)"#\),$/).map(([name, hash, text]) => ({ name, hash, document: JSON.parse(text!) as unknown }));
  assert.deepEqual(swift, expected);
});

test("the device answers the XCTests read are the contract's own about the account's id", () => {
  const dir = ["pairing-api", "v1", "examples", "device"];
  const expected = ["invalid", "valid"].flatMap((kind) =>
    files(...dir, kind)
      .filter((f) => kind === "valid" || f.startsWith("account-id-"))
      .map((f) => ({ name: `${kind}/${f}`, answer: json(...dir, kind, f) })),
  );
  assert.ok(expected.some((e) => e.name.startsWith("valid/")) && expected.some((e) => e.name.startsWith("invalid/")));
  const swift = rows("devices", /^ {8}\("([^"]+)", #"(.*)"#\),$/).map(([name, text]) => ({ name, answer: JSON.parse(text!) as unknown }));
  assert.deepEqual(swift, expected);
});

const CACHE = "ios/App/App/FileClassCache.swift";
const SHELL = "ios/App/App/ShellViewController.swift";
const SCENE = "ios/App/App/SceneDelegate.swift";
const flat = (v: string): string => v.replace(/\s+/g, " ");
const count = (v: string, re: RegExp): number => [...v.matchAll(re)].length;
/** A file's bytes read or written, or a folder listed, by the system's calls. */
const FILE_BYTES = /\.\s*write\s*\(\s*to\s*:|\bcreateFile\b|\bcontents\s*\(\s*atPath|\bcontentsOfDirectory\b/;
/** The one write: the folder is left out of backups first, and the file is whole and readable only while the phone is unlocked. */
const WRITE =
  "private func write(_ file: URL, _ bytes: [UInt8]) throws { try folder.prepare() try Data(bytes).write(to: file, options: [.atomic, .completeFileProtection]) }";
/** Without its comments, which stand between a function's lines. */
const code = (v: string): string => flat(v.replace(/^\s*\/\/.*$/gm, ""));

const CHECKS = new Map<string, Check>([
  ["files elsewhere", hitsWhen((path, v) => posix(path).startsWith("ios/App/App/") && posix(path) !== CACHE && FILE_BYTES.test(v))],
  ["another write", hitsWhen((path, v) => posix(path) === CACHE && (!code(v).includes(WRITE) || count(v, /\bwrite\s*\(\s*to\s*:/g) !== 1 || /\bcreateFile\b/.test(v)))],
  [
    "a screen gone that goes on",
    hitsWhen((path, v) => {
      if (posix(path) === SCENE) return !code(v).includes("func sceneDidDisconnect(_ scene: UIScene) { (window?.rootViewController as? ShellViewController)?.close() window = nil }");
      return posix(path) === SHELL && !code(v).includes("func close() { classes?.close() riderSession?.drop() }");
    }),
  ],
]);

const swap = (check: string, path: string, from: string, to: string): Mutation => [check, at(path), from, to, false];
const MUTATIONS: Mutation[] = [
  swap("files elsewhere", SHELL, "    func close() {\n", "    func planted(_ d: Data, _ u: URL) throws { try d.write(to: u) }\n    func close() {\n"),
  swap("files elsewhere", SHELL, "    func close() {\n", "    func planted(_ f: FileManager) { _ = f.contents(atPath: a) }\n    func close() {\n"),
  swap("another write", CACHE, ".completeFileProtection", ".noFileProtection"),
  swap("another write", CACHE, "[.atomic, .completeFileProtection]", "[.completeFileProtection]"),
  swap("another write", CACHE, "        try folder.prepare()\n", ""),
  swap("another write", CACHE, "    func clear() throws {\n", "    func planted(_ u: URL) throws { try Data().write(to: u) }\n    func clear() throws {\n"),
  swap("a screen gone that goes on", SCENE, "(window?.rootViewController as? ShellViewController)?.close()", "_ = scene"),
  swap("a screen gone that goes on", SHELL, "        classes?.close()\n", ""),
];

test("a class's file is written in one way and in one file, and a screen that goes stops its work", () => {
  assert.deepEqual(swiftFiles.flatMap((f) => [...CHECKS].filter(([, hit]) => hit(f.path, f.text)).map(([name]) => `${f.path}: ${name}`)), []);
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, iosText), []);
});
