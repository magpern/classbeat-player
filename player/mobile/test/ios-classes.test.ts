// The iOS app's class cache and sync (issue #1133, ADR 0016 sections 3 and 4), what its XCTests cannot
// hold by themselves: the examples they replay are the schema's own, a class's file is written in one place
// and in one way, and a screen that goes stops its sync and its pairing.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { filesElsewhere } from "./ios-files.ts";
import { hitsWhen, iosText, swiftFiles } from "./ios-sources.ts";
import { strictRead } from "./swift-strict.ts";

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
const FLUSHES = "ios/App/App/DiskFlush.swift";
const ANSWERS = "ios/App/App/PageAnswers.swift";
const ANSWERS_FIRST = "    func answer(_ call: PageCall, _ data: [String: Any]) {\n";
const SHELL = "ios/App/App/ShellViewController.swift";
const SCENE = "ios/App/App/SceneDelegate.swift";
const FIRST = "ios/App/App/FirstLaunch.swift";
const FOLDER = "ios/App/App/ClassCacheFolder.swift";
/** What may empty the Keychain, by file (issue #1244): only a mark that is missing in both places, with no class folder
 * from before, and that folder is made only once the mark is on the disk. */
const FIRST_LAUNCH: Readonly<Record<string, readonly string[]>> = {
  [FIRST]: [
    "case .there: return defaults.bool(forKey: Self.markerKey) || settled() case .unknown: return false case .missing: break } reread() if defaults.bool(forKey: Self.markerKey) { _ = keep() return true } if classesBefore != .missing { return false } guard wipe(), keep() else { return false } defaults.set(true, forKey: Self.markerKey) return true }",
    "try Data().write(to: mark, options: [.noFileProtection]) } catch { return false } return settled() }",
    "private func settled() -> Bool { do { try flush(mark) try flush(base) return true } catch { return false } }",
    'static let fileName = "opened"',
  ],
  [FOLDER]: ["guard first(root, Presence.of(folder.url)), (try? folder.prepare()) != nil else { return (ClosedSecretStore(), ClosedClassCache()) } return (store(), "],
  [SHELL]: ["first: { FirstLaunch(base: $0, classesBefore: $1).run { KeychainSecretStore.deleteAll(keychain) } },"],
};
/** The shell reads the Keychain and the classes as it is made, so it is made only once the phone can be read (issue #1244). */
const SHELL_MADE = "self.window = window shellWait.whenReadable { [weak self] in self?.window?.rootViewController = ShellViewController() } if window.rootViewController == nil { window.rootViewController = UIViewController() } window.makeKeyAndVisible() }";
const MODES = "ios/App/App/DefaultsModeStore.swift";
const HOLDER = "ios/App/App/ModeHolder.swift";
/** A switch is marked on the disk before anything of it changes, and the mark goes after the last change; whatever is not
 * certain counts as a switch cut short. */
const SWITCH: Readonly<Record<string, readonly string[]>> = {
  [MODES]: [
    "func wipePending() -> Bool { guard let file = file, Presence.of(file, look) == .missing else { return true } reread() if defaults.bool(forKey: Self.wipeKey) { return true } return defaults.string(forKey: Self.modeKey) == nil && !defaults.bool(forKey: FirstLaunch.markerKey) }",
    "if pending { try? mark() } else if let file = file, Presence.of(file, look) != .missing { try FileManager.default.removeItem(at: file) } }",
    "try Data().write(to: file, options: [.noFileProtection]) try flush(file) try flush(base) }",
    // Beside FirstLaunch's own mark, and never that one.
    'static let fileName = "switching"',
  ],
  [HOLDER]: [
    "var failed: [String] = [] do { try store.setWipePending(true) } catch { failed.append(Self.storeFailure) } if target == .rider && !starting {",
    "func start() { let cutShort = store.wipePending() let last = store.read() reask = ",
    "if cutShort || last == Mode.instructor.stored { _ = switchTo(.rider, starting: true) return }",
    "private func finish(_ target: Mode, _ dropped: [String], _ starting: Bool) -> Bool { guard !closed, let effects = effects else { return false } var failed = dropped",
    "if !failed.isEmpty { effects.fatal(failed) return false } try? store.setWipePending(false) if starting { do { try store.write(Mode.rider.stored) } catch { effects.fatal([Self.storeFailure]) return false } } current = target effects.open(target)",
  ],
  [SHELL]: ["let store = DefaultsModeStore(base: try? ClassCacheFolder.applicationSupport()) try controller.start(device: device, store: store,"],
};
const KEYCHAIN = "ios/App/App/KeychainSecretStore.swift";
const KEYCHAIN_TESTS = "ios/App/AppTests/KeychainSecretStoreTests.swift";
/** Every line that names what empties the whole Keychain, by file and in order. */
const EMPTIED: Readonly<Record<string, readonly string[]>> = {
  [KEYCHAIN]: ["static func deleteAll(_ keychain: KeychainCalls) -> Bool {"],
  [SHELL]: ["first: { FirstLaunch(base: $0, classesBefore: $1).run { KeychainSecretStore.deleteAll(keychain) } },"],
  [KEYCHAIN_TESTS]: [
    "XCTAssertTrue(KeychainSecretStore.deleteAll(keychain))",
    "XCTAssertFalse(KeychainSecretStore.deleteAll(keychain))",
    "XCTAssertTrue(KeychainSecretStore.deleteAll(keychain))",
  ],
  "ios/App/AppTests/FirstLaunchTests.swift": ["}, reread: reread).run { KeychainSecretStore.deleteAll(self.keychain) }"],
  "ios/App/AppTests/UnlockWaitTests.swift": [
    "first: { FirstLaunch(base: $0, classesBefore: $1, defaults: defaults).run { KeychainSecretStore.deleteAll(keychain) } },",
  ],
};
/** Every line of the app that names what sets or takes away the mark of a switch, by file and in order: it goes in one place. */
const MARKED: Readonly<Record<string, readonly string[]>> = {
  [HOLDER]: [
    "func setWipePending(_ pending: Bool) throws",
    "do { try store.setWipePending(true) } catch { failed.append(Self.storeFailure) }",
    "try? store.setWipePending(false)",
  ],
  [MODES]: [
    'static let wipeKey = ""',
    "if defaults.bool(forKey: Self.wipeKey) { return true }",
    "func setWipePending(_ pending: Bool) throws {",
    "defaults.set(pending, forKey: Self.wipeKey)",
    "guard defaults.bool(forKey: Self.wipeKey) == pending else { throw NotWritten() }",
  ],
};
/** The lines of code that hold a name, each with its strings' words out. */
const naming = (v: string, name: RegExp): string[] => strictRead(v).code.split("\n").filter((l) => name.test(l)).map((l) => l.trim().replace(/" *"/g, '""'));
const emptied = (v: string): string[] => naming(v, /\bdeleteAll\b/);
const flat = (v: string): string => v.replace(/\s+/g, " ");
/** The one write: the folder is left out of backups first, the file is whole and readable only while the phone is unlocked, and it is
 * flushed before it takes its name (issue #1185). */
const WRITE =
  "private func write(_ file: URL, _ bytes: [UInt8]) throws { try folder.prepare() let temporary = file.appendingPathExtension(\"tmp\") do { try Data(bytes).write(to: temporary, options: [.atomic, .completeFileProtection]) try flush(temporary) guard rename(temporary.path, file.path) == 0 else { throw ClassCacheError.notWritten } } catch let fault { try? files.removeItem(at: temporary) throw fault } }";
/** The one flush: a file that could not be opened or flushed is an error, never passed over. */
const FLUSH =
  "static func flush(_ url: URL) throws { let fd = open(url.path, O_RDONLY) guard fd >= 0 else { throw NotFlushed() } defer { _ = close(fd) } guard fsync(fd) == 0 else { throw NotFlushed() } }";
/** Without its comments, which stand between a function's lines. */
const code = (v: string): string => flat(v.replace(/^\s*\/\/.*$/gm, ""));

const CHECKS = new Map<string, Check>([
  ["files elsewhere", filesElsewhere],
  ["another write", hitsWhen((path, v) => posix(path) === CACHE && !code(v).includes(WRITE))],
  ["a flush that may fail unseen", hitsWhen((path, v) => posix(path) === FLUSHES && !code(v).includes(FLUSH))],
  // The state is written only once the classes it counts, and their names, are on the disk (issue #1185).
  ["a state before its classes", hitsWhen((path, v) => posix(path) === CACHE && !/try flush\(documents\) \} try flush\(folder\.url\) try write\(stateFile, [^;]*?\) try flush\(folder\.url\) \}/.test(code(v)))],
  ["a switch not marked", hitsWhen((path, v) => (SWITCH[posix(path)] ?? []).some((part) => !code(v).includes(part)))],
  ["a mark set or gone elsewhere", hitsWhen((path, v) => posix(path).startsWith("ios/App/App/") && JSON.stringify(naming(v, /\b(setWipePending|wipeKey)\b/)) !== JSON.stringify(MARKED[posix(path)] ?? []))],
  ["the Keychain emptied elsewhere", hitsWhen((path, v) => JSON.stringify(emptied(v)) !== JSON.stringify(EMPTIED[posix(path)] ?? []))],
  ["a wipe on a doubt", hitsWhen((path, v) => (FIRST_LAUNCH[posix(path)] ?? []).some((part) => !code(v).includes(part)))],
  [
    "a shell before the unlock",
    hitsWhen((path, v) => {
      const made = code(v).match(/\bShellViewController\s*(?:\.\s*init\s*)?\(/g)?.length ?? 0;
      return posix(path) === SCENE ? made !== 1 || !code(v).includes(SHELL_MADE) : made > 0 && posix(path).startsWith("ios/App/App/");
    }),
  ],
  [
    "a screen gone that goes on",
    hitsWhen((path, v) => {
      if (posix(path) === SCENE) return !code(v).includes("func sceneDidDisconnect(_ scene: UIScene) { (window?.rootViewController as? ShellViewController)?.close() window = nil }");
      return posix(path) === SHELL && !code(v).includes("func close() { controller?.close() classes?.close() riderSession?.drop() }");
    }),
  ],
]);

const swap = (check: string, path: string, from: string, to: string): Mutation => [check, at(path), from, to, false];
/** Every way to a file that is not a listed line, in a file that has none and in the cache's own. */
const PLANTED = [
  "try d.write(to: u)",
  "try text.write(toFile: p, atomically: true, encoding: .utf8)",
  "try text\n            .write(\n                toFile: p, atomically: true, encoding: .utf8)",
  "try text . write (toFile: p, atomically: true, encoding: .utf8)",
  "try text.`write`(toFile: p, atomically: true, encoding: .utf8)",
  "let kept = text.write",
  "let a = [\"\\(text.write(toFile: p, atomically: true, encoding: .utf8))\"]",
  "write(fd, a, n)",
  "let fd = open(p, 1)",
  "link(p, q)",
  "read(fd, a, n)",
  "rename(p, q)",
  "let kept = rename",
  "let d = try Data(contentsOf: u)",
  "let t = try String(contentsOfFile: p, encoding: .utf8)",
  "f.createFile(atPath: p, contents: d)",
  "let d = f.contents(atPath: p)",
  "let n = try f.contentsOfDirectory(atPath: p)",
  "let n = try f.subpathsOfDirectory(atPath: p)",
  "let e = f.enumerator(atPath: p)",
  ...["moveItem", "copyItem", "linkItem"].map((m) => `try f.${m}(at: u, to: v)`),
  "_ = try f.replaceItemAt(u, withItemAt: v)",
  "try f.createSymbolicLink(at: u, withDestinationURL: v)",
  "try f.createDirectory(at: u, withIntermediateDirectories: true)",
  "try f.removeItem(at: u)",
  "try f.trashItem(at: u, resultingItemURL: nil)",
  "let h = try FileHandle(forWritingTo: u)",
  "let s = OutputStream(url: u, append: true)",
  "let s = InputStream(url: u)",
  "let f = FileManager.default",
];
const plant = (path: string, line: string): Mutation => {
  const first = path === CACHE ? "    func clear() throws {\n" : ANSWERS_FIRST;
  return swap("files elsewhere", path, first, `    func planted() throws {\n        ${line}\n    }\n${first}`);
};
const MUTATIONS: Mutation[] = [
  ...PLANTED.flatMap((line) => [plant(ANSWERS, line), plant(CACHE, line)]),
  swap("another write", CACHE, ".completeFileProtection", ".noFileProtection"),
  swap("another write", CACHE, "[.atomic, .completeFileProtection]", "[.completeFileProtection]"),
  swap("another write", CACHE, "        try folder.prepare()\n", ""),
  swap("another write", CACHE, "            try flush(temporary)\n", ""),
  swap("another write", CACHE, "guard rename(temporary.path, file.path) == 0 else { throw ClassCacheError.notWritten }", "_ = rename(temporary.path, file.path)"),
  swap("another write", CACHE, "            throw fault\n", ""),
  swap("a flush that may fail unseen", FLUSHES, "guard fsync(fd) == 0 else { throw NotFlushed() }", "_ = fsync(fd)"),
  swap("a flush that may fail unseen", FLUSHES, "guard fd >= 0 else { throw NotFlushed() }", "guard fd >= 0 else { return }"),
  swap("a state before its classes", CACHE, "        if exists(documents) { try flush(documents) }\n        try flush(folder.url)\n", ""),
  swap("files elsewhere", CACHE, "                try? files.removeItem(at: documents.appendingPathComponent(name))\n", ""),
  swap("a shell before the unlock", SCENE, "shellWait.whenReadable { [weak self] in self?.window?.rootViewController = ShellViewController() }", "window.rootViewController = ShellViewController()"),
  swap("a shell before the unlock", SCENE, "window.rootViewController = UIViewController()", "window.rootViewController = ShellViewController()"),
  swap("the Keychain emptied elsewhere", SHELL, "        let keychain = SystemKeychain()\n", "        let keychain = SystemKeychain()\n        _ = KeychainSecretStore.deleteAll(keychain)\n"),
  swap("the Keychain emptied elsewhere", SHELL, "        let keychain = SystemKeychain()\n", "        let keychain = SystemKeychain()\n        let empty = KeychainSecretStore.deleteAll\n"),
  swap("the Keychain emptied elsewhere", ANSWERS, ANSWERS_FIRST, `    let planted = KeychainSecretStore.deleteAll(SystemKeychain())\n${ANSWERS_FIRST}`),
  swap("a switch not marked", MODES, "        reread()\n", ""),
  swap("a switch not marked", MODES, "defaults.string(forKey: Self.modeKey) == nil && !defaults.bool(forKey: FirstLaunch.markerKey)", "false"),
  swap("a switch not marked", MODES, "== .missing else", "!= .there else"),
  swap("a switch not marked", MODES, "        try flush(file)\n", ""),
  swap("a switch not marked", MODES, "        try flush(base)\n", ""),
  swap("a switch not marked", HOLDER, "        do { try store.setWipePending(true) } catch { failed.append(Self.storeFailure) }\n", ""),
  swap("a switch not marked", HOLDER, " || last == Mode.instructor.stored", ""),
  swap("a switch not marked", HOLDER, "        let cutShort = store.wipePending()\n        let last = store.read()\n", "        let last = store.read()\n        let cutShort = store.wipePending()\n"),
  swap("a switch not marked", HOLDER, "            effects.fatal(failed)\n            return false\n", "            effects.fatal(failed)\n"),
  swap("a switch not marked", MODES, 'fileName = "switching"', 'fileName = "opened"'),
  swap("a wipe on a doubt", FIRST, 'fileName = "opened"', 'fileName = "switching"'),
  swap("a mark set or gone elsewhere", HOLDER, "        var failed = dropped\n", "        var failed = dropped\n        try? store.setWipePending(false)\n"),
  swap("a mark set or gone elsewhere", HOLDER, "        var failed = dropped\n", "        var failed = dropped\n        let unmark = store.setWipePending\n"),
  swap("a mark set or gone elsewhere", MODES, "        reread()\n", "        reread()\n        defaults.removeObject(forKey: Self.wipeKey)\n"),
  swap("a mark set or gone elsewhere", ANSWERS, ANSWERS_FIRST, `    let planted = UserDefaults.standard.removeObject(forKey: DefaultsModeStore.wipeKey)\n${ANSWERS_FIRST}`),
  swap("a switch not marked", SHELL, "base: try? ClassCacheFolder.applicationSupport()", "base: nil"),
  swap("a wipe on a doubt", FIRST, "        reread()\n", ""),
  swap("a wipe on a doubt", FIRST, "        if classesBefore != .missing { return false }\n", ""),
  swap("a wipe on a doubt", FIRST, "case .unknown: return false", "case .unknown: break"),
  swap("a wipe on a doubt", FIRST, " || settled()", " || true"),
  swap("a wipe on a doubt", FIRST, "            try flush(mark)\n", ""),
  swap("a wipe on a doubt", FIRST, "            try flush(base)\n", ""),
  swap("a wipe on a doubt", FOLDER, "Presence.of(folder.url)", ".missing"),
  swap("a wipe on a doubt", SHELL, "classesBefore: $1", "classesBefore: .missing"),
  swap("a shell before the unlock", ANSWERS, ANSWERS_FIRST, `    let planted = ShellViewController()\n${ANSWERS_FIRST}`),
  swap("a screen gone that goes on", SCENE, "(window?.rootViewController as? ShellViewController)?.close()", "_ = scene"),
  swap("a screen gone that goes on", SHELL, "        classes?.close()\n", ""),
  swap("a screen gone that goes on", SHELL, "        controller?.close()\n", ""),
  swap("a switch not marked", HOLDER, "guard !closed, let effects", "guard let effects"),
];

test("a class's file is written in one way and in one file, and a screen that goes stops its work", () => {
  assert.deepEqual(swiftFiles.flatMap((f) => [...CHECKS].filter(([, hit]) => hit(f.path, f.text)).map(([name]) => `${f.path}: ${name}`)), []);
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, iosText), []);
});
