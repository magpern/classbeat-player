// Where the iOS app's Swift may touch files (issue #1133, ADR 0016 section 4), as an allowlist: every line
// that names a system call for files, or anything called `write`. Anything new fails until it is added here on
// purpose. The other names the app may use at all are in ios-system-names.ts.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { isSwift } from "./ios-sources.ts";
import { strictRead } from "./swift-strict.ts";

const posix = (path: string): string => path.split(sep).join("/");
const APP = "ios/App/App/";

const FILES = new RegExp(
  [
    // `write` whatever it is called on or given: our own functions have the name too, so their lines are listed.
    /\bwrite\b/,
    // C's own, which are called with nothing before them.
    /(?<!\.\s*|\bfunc\s+)\b(?:open|openat|read|link|creat|rename|unlink|remove|mkdir|truncate|dup|mmap|fopen|freopen|fdopen)\s*\(/,
    // This one is on the list of names, so it counts without a call too: kept under another name it would pass.
    /\brename\b/,
    // The types that reach files, and what FileManager does.
    /\b(?:FileManager|FileHandle|FileWrapper|InputStream|OutputStream|Stream|FileDescriptor|DispatchIO|NSFileCoordinator|NSKeyedArchiver)\b/,
    /\b(?:contents|contentsEqual|createFile|createDirectory|createSymbolicLink|(?:copy|move|replace|link|remove|trash)Item(?:At)?|enumerator|(?:attributesOf|destinationOf)\w+|setAttributes)\b/,
    /\b(?:contentsOf\w+|subpaths\w*|fileExists|checkResourceIsReachable|is(?:Readable|Writable|Deletable|Executable)File|temporaryDirectory|(?:set)?[rR]esourceValues|resourceBytes)\b/,
    // Something made from a file: `Data(contentsOf:)`.
    /\bcontentsOf\s*:/,
  ]
    .map((r) => r.source)
    .join("|"),
);

/** Each such line of the app without its comments and strings, by file and in order. */
export const FILE_LINES: Readonly<Record<string, readonly string[]>> = {
  "ClassCacheFolder.swift": [
    "private let files: FileManager",
    "init(base: URL, files: FileManager = .default) {",
    "static func applicationSupport(_ files: FileManager = .default) throws -> URL {",
    "try files.createDirectory(at: url, withIntermediateDirectories: true)",
    "try marked.setResourceValues(values)",
    "guard try check.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true else {",
    "base: () throws -> URL, first: (URL, Presence) -> Bool, store: () -> SecretStore, files: FileManager = .default",
    "if files.fileExists(atPath: url.path) { try files.removeItem(at: url) }",
    "return (try? check.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) == true",
  ],
  "DefaultsModeStore.swift": [
    "func write(_ value: String) throws {",
    "try FileManager.default.removeItem(at: file)",
    "try Data().write(to: file, options: [.noFileProtection])",
  ],
  "DiskFlush.swift": [
    "let fd = open(url.path, O_RDONLY)",
  ],
  "FileClassCache.swift": [
    "private let files: FileManager",
    "folder: ClassCacheFolder, files: FileManager = .default, stop: @escaping () -> Bool = { false },",
    "self.delete = delete ?? { try files.removeItem(at: $0) }",
    "private func exists(_ file: URL) -> Bool { files.fileExists(atPath: file.path) }",
    "if let data = files.contents(atPath: file.path) { return Array(data) }",
    "private func write(_ file: URL, _ bytes: [UInt8]) throws {",
    "try Data(bytes).write(to: temporary, options: [.atomic, .completeFileProtection])",
    "guard rename(temporary.path, file.path) == 0 else { throw ClassCacheError.notWritten }",
    "try? files.removeItem(at: temporary)",
    'try write(stateFile, Array(parts.joined(separator: "  ").utf8))',
    "try? files.removeItem(at: documents.appendingPathComponent(name))",
    "return try files.contentsOfDirectory(atPath: documents.path)",
    "if let file = try? self.file(id, Self.rowSuffix), let text = ClassRowFile.text(hash, size, row) { try? write(file, text) }",
    "guard let canonical = try? CanonicalJson.write(value), canonical == text else { return nil }",
    "try files.createDirectory(at: documents, withIntermediateDirectories: true)",
    "try write(file, text)",
    "for file in both where exists(file) { try files.removeItem(at: file) }",
    "for name in try files.contentsOfDirectory(atPath: documents.path) { try? delete(documents.appendingPathComponent(name)) }",
    "guard try files.contentsOfDirectory(atPath: documents.path).isEmpty else { throw ClassCacheError.notCleared }",
  ],
  "FirstLaunch.swift": [
    "guard try url.checkResourceIsReachable() else { throw CocoaError(.fileReadUnknown) }",
    "try Data().write(to: mark, options: [.noFileProtection])",
  ],
  "ModeHolder.swift": [
    "func write(_ value: String) throws",
    "try? store.write(Mode.rider.stored)",
    "do { try store.write(Mode.rider.stored) } catch {",
    "do { try store.write(Mode.instructor.stored) } catch { failed.append(Self.storeFailure) }",
    "do { try store.write(Mode.rider.stored) } catch {",
  ],
  "Policy/CanonicalJson.swift": [
    "static func write(_ value: Any) throws -> [UInt8] {",
    "try write(value, &out)",
    "private static func write(_ value: Any, _ out: inout [UInt8]) throws {",
    "try write(object[key] ?? NSNull(), &out)",
    "try write(item, &out)",
  ],
  "Policy/ClassAnswers.swift": [
    "let text = try? CanonicalJson.write(document), CanonicalJson.hash(text) == hash else { return .unusable }",
  ],
  "Policy/ClassRowFile.swift": [
    "guard let line = try? CanonicalJson.write(shown) else { return nil }",
  ],
  "RiderSocket.swift": [
    "read(task)",
  ],
};

export const fileLines = (text: string): string[] =>
  strictRead(text)
    .code.split("\n")
    .map((l) => l.trim())
    .filter((l) => FILES.test(l));

/** A check that hits when an app file's lines about files are not exactly the listed ones. */
export const filesElsewhere: Check = (path, text) => {
  const p = posix(path);
  if (!isSwift(p) || !p.startsWith(APP)) return false;
  return JSON.stringify(fileLines(text)) !== JSON.stringify(FILE_LINES[p.slice(APP.length)] ?? []);
};
