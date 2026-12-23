// What no Swift file of the iOS app or its tests may hold, because the rule guards could not read it
// (issue #1152, ADR 0016 section 8): the syntax swift-strict.ts refuses, and a method that loads,
// opens or shows a page when it is kept for later or its call is split over lines. The way past a refusal is to
// write the line another way; if that is impossible, list it here, exactly as it stands.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { isSwift } from "./ios-sources.ts";
import { strictRead, type Refusal } from "./swift-strict.ts";

const posix = (path: string): string => path.split(sep).join("/");
const lineOf = (text: string, at: number): string => text.slice(text.lastIndexOf("\n", at - 1) + 1).split("\n", 1)[0]!.trim();

/** The names whose first argument may be an address, `show`, which gives the room screen its page, and `init`, which makes one. */
const WAYS = /\b(load|loadRequest|open|openURL|openPage|show|init)\b/g;
/** A leading dot with no value before it: a case of an enum (`case .load`, `= .open`, `a ? .load : .refuse`). */
const NO_VALUE_BEFORE = /(?:[[(,:={]|\s\?|(?<![\w$.])(?:case|return))\s*$/;

/** Each of those names that is neither declared, a case, nor called whole on its own line. */
export function keptOrSplit(code: string): Refusal[] {
  const refusals: Refusal[] = [];
  for (const m of code.matchAll(WAYS)) {
    const name = m[1]!;
    const before = code.slice(Math.max(0, m.index - 200), m.index);
    const after = code.slice(m.index + name.length);
    const dot = before.endsWith(".");
    if (/\bfunc +$/.test(before) || (name === "init" && !dot)) continue;
    if (dot && name !== "init" && NO_VALUE_BEFORE.test(before.slice(0, -1)) && !/^\s*\(/.test(after)) continue;
    if (name === "init" && !/(?<![\w$.])(?:self|super)\.$|(?<!\w)(?!Self\.$)[A-Z]\w*\.$/.test(before)) {
      const fix = "write the type's name in front, Name(…), so that the guards see what is made";
      refusals.push({ at: m.index, what: "init: made without the name of its type", fix, listable: false });
      continue;
    }
    const refuse = (what: string, fix: string): void => void refusals.push({ at: m.index, what: `${name}: ${what}`, fix, listable: true });
    if (after[0] !== "(" || /^\(\s*(\w+\s*:\s*)+\)/.test(after)) {
      refuse("a way to load, open or make something, kept or handed on", "call it where it is needed, name( on one line; give a value of ours another name");
      continue;
    }
    let depth = 0;
    let end = 0;
    do depth += after[end] === "(" ? 1 : after[end] === ")" ? -1 : 0;
    while (++end < after.length && depth > 0);
    if (depth > 0 || after.slice(0, end).includes("\n")) refuse("a call split over lines", "write the call on one line, with its longer arguments named in a let before it");
  }
  return refusals;
}

/** The only lines let through, by file, each exactly as it stands. */
export const EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  "ios/App/App/PageQuestion.swift": ["var open: Bool { waiting != nil }"],
  // The one conditional block: both of its branches are pinned by the BuildFlavor check.
  "ios/App/App/Policy/BuildFlavor.swift": ["#if DEBUG", "#else", "#endif"],
  "ios/App/App/Policy/NavigationPolicy.swift": ["case load, browser, refuse"],
  "ios/App/App/Policy/PairingProtocol.swift": [
    'case .retry(let afterMs): return "Retry(\\(afterMs.map(String.init) ?? "nil"))"',
  ],
  "ios/App/App/Policy/PairingScreenModel.swift": [
    "case cancel, open, proceed, rider, startAgain",
    'let open = Key(label: returned ? "Open the page again" : "Open the site", main: true, action: .open)',
    'return Screen(lead: lead, act: steps, keys: [open, Key(label: "Cancel", main: false, action: .cancel)])',
  ],
  "ios/App/AppTests/BackendTransportTests.swift": [
    'for raw in [nil, "", "-1", "1.5", "123456", "Wed, 21 Oct 2026 07:28:00 GMT", "7\\n8", "\\u{0667}"] {',
  ],
  "ios/App/AppTests/CanonicalJsonTests.swift": [
    'private let accented = "\\u{e9}"',
    'XCTAssertEqual(canonical(#"{"\\uff61":2,"\\ud83d\\ude00":1}"#), "{\\"\\u{1F600}\\":1,\\"\\u{FF61}\\":2}")',
  ],
  "ios/App/AppTests/ClassCacheFolderTests.swift": [
    "let open: () -> SecretStore = { opened += 1; return FakeStore() }",
    "let (store, cache) = ClassCacheFolder.launch(base: root, store: open)",
  ],
  "ios/App/AppTests/InstructorIntentsTests.swift": ['let accented = "\\u{c9}cho"'],
  "ios/App/AppTests/ModeControllerTests.swift": ["toRider = `switch`", "session.open { _ in }"],
  "ios/App/AppTests/NavigationPolicyTests.swift": [
    'XCTAssertEqual(NavigationPolicy.decodePath("/a%20b/%C3%A9"), "/a b/\\u{e9}")',
  ],
  "ios/App/AppTests/PageQuestionTests.swift": ["XCTAssertFalse(question.open)"],
  "ios/App/AppTests/PairingFakes.swift": ["var open: Int { waiting.count }"],
  "ios/App/AppTests/PairingProtocolTests.swift": [
    'XCTAssertEqual(PairingProtocol.parsePoll(ok(FakeBackend.tokenBody(email: " a@b.test\\u{200B} "))), .ok(token: Secrets.token(), email: "a@b.test", accountId: Accounts.a))',
  ],
  "ios/App/AppTests/PairingServiceTests.swift": [
    "XCTAssertEqual(rig.backend.open, 0)",
    'XCTAssertEqual(rig.backend.open, 0, "nothing waits", file: file, line: line)',
  ],
};

/** The refusals in a file, each as a line to read: where, what, and what to do. */
export function unreadable(path: string, text: string): string[] {
  const { refusals, code } = strictRead(text);
  const listed = EXCEPTIONS[posix(path)] ?? [];
  return [...refusals, ...keptOrSplit(code)]
    .filter((r) => !r.listable || !listed.includes(lineOf(text, r.at)))
    .map((r) => {
      const last = r.listable ? "or list the line in EXCEPTIONS (test/ios-readable.ts)" : "this cannot be listed";
      return `${posix(path)}:${text.slice(0, r.at).split("\n").length}: ${r.what}. To do: ${r.fix}; ${last}. Line: ${lineOf(text, r.at)}`;
    });
}
export const cannotRead: Check = (path, text) => isSwift(path) && unreadable(path, text).length > 0;
