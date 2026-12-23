// The names in the iOS app's Swift and its tests (issue #1152, ADR 0016 section 8): each kind of fault is
// shown to fail in an app file and in a test file, and its message says what to write.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { NAME_CHECKS, nameLines } from "./ios-names.ts";
import { OWN } from "./ios-own-names.ts";
import { reachesElsewhere, reachingLines } from "./ios-reach.ts";
import { iosText, swiftFiles } from "./ios-sources.ts";
import { APP_MEMBERS, APP_NAMES, APP_WORDS, TEST_NAMES } from "./ios-system-names.ts";
import { scopes } from "./swift-scopes.ts";
import { strictRead } from "./swift-strict.ts";
import { freeWords, membersOff, ownWords, sharedWords } from "./swift-words.ts";

const at = (path: string): string => join(...path.split("/"));
const NAV = [at("ios/App/App/LockedNavigation.swift"), "    private let inner: WebViewDelegationHandler\n"] as const;
const FAKES = [at("ios/App/AppTests/FakeHttp.swift"), "import XCTest\n"] as const;
const CHECKS = new Map([...NAME_CHECKS, ["an address off its list", reachesElsewhere] as const]);
const plant = (check: string, [path, line]: readonly [string, string], swift: string): Mutation => [check, path, line, `${line}    ${swift.replaceAll("$", "$$$$")}\n`, false];
const inBoth = (check: string, lines: readonly string[]): Mutation[] => lines.flatMap((l) => [plant(check, NAV, l), plant(check, FAKES, l)]);

test("the names in the Swift sources pass the checks", () => {
  assert.deepEqual(swiftFiles.flatMap((f) => nameLines(f.path, f.text)), []);
});

test("each list of our own names is of a real file, and the app gives a name to two types only where it did", () => {
  const app = swiftFiles.filter((f) => !f.path.includes("AppTests")).flatMap((f) => scopes(strictRead(f.text).code).declared.map((d) => d.name)).sort();
  assert.deepEqual(app.filter((n, i) => n === app[i - 1]), ["Device", "Refusal"]);
  assert.deepEqual(Object.keys(OWN).filter((path) => !swiftFiles.some((f) => f.path === at(`ios/App/${path}`))), []);
});

/** The usual places where a name is bound; `Data` is on the list, `BuildFlavor` is ours and other guards go by it. */
const BINDINGS = ["Data", "BuildFlavor"].flatMap((n) => [
  `func planted(${n}: Int) {}`, `func planted(_ ${n}: Int) {}`, `func planted(a ${n}: Int) {}`, `func planted(\n        _\n        ${n}: Int\n    ) {}`, `func planted(${n} a: Int) {}`,
  `func planted(a: Int = 1, ${n}: Int) {}`, `init(${n}: Int) {}`, `subscript(${n}: Int) -> Int { 1 }`, `func ${n}() {}`, `let ${n} = 1`, `var ${n}: Int { 1 }`, `let\n        ${n} = 1`,
  `let a = 1, ${n} = 2`, `let a: Int, ${n}: Int`, `let (a, ${n}) = b`, `let (a: ${n}, b) = c`, `let a = b, (${n}, c) = d`, `lazy var ${n} = 1`, `f { ${n} in }`, `f { a, ${n} in }`, `f { ${n}, a in }`, `f { (${n}) in }`, `f { (a, ${n}) in }`,
  `f { (${n}: Int) in }`, `f { (_ ${n}: Int) in }`, `f { [weak self] ${n} in }`, `f { [weak ${n}] in }`, `f { [${n}] in }`, `f { [${n} = x] in }`, `f { ${n} -> Int in 1 }`, `f {\n        ${n}\n        in }`,
  `f { (\n        a,\n        ${n}\n    ) in }`, `for ${n} in x {}`, `for (a, ${n}) in x {}`, `for\n        ${n}\n        in x {}`, `for case let ${n}? in x {}`, `for case let .a(${n}) in x {}`, `f { a in for ${n} in a {} }`,
  `if case let .a(${n}) = x {}`, `if case .a(let ${n}) = x {}`, `if case .a(b: var ${n}) = x {}`, `switch x { case let .a(b: ${n}): c }`, `switch x { case let .a(\n        ${n}\n    ): c }`, `switch x { case let (a, .b(${n})): c }`,
  `if let ${n} {}`, `if let ${n} = x {}`, `guard let a = b, let ${n} = c else {}`, `while let ${n} = x {}`, `enum PageGate { case ${n} }`, `enum PageGate { case ${n}(Int) }`, `enum PageGate { case a,\n        ${n}\n    }`,
  `enum PageGate { case a(Int), ${n}\n    }`, `enum PageGate: String { case a = "x", ${n}\n    }`, `enum PageGate: String { case a =\n        "x",\n        b = "y", ${n}\n    }`, `enum PageGate { case a\n        , ${n}\n    }`,
  `enum PageGate { case\n        a, ${n}\n    }`, `if case let Way<Int>.a(${n}) = x {}`, `let .a((b, c), ${n}) = x`, `var a: Int { get { 1 } set(${n}) {} }`, `var a = 1 { didSet(${n}) {} }`, `do {} catch let ${n} {}`, `${n}: for a in b {}`,
]);
const LANGUAGE = [
  "func min(_ a: Int, _ b: Int) -> Int { b }", "let a = 1, min = 2", "let a = f(1),\n        max: (Int) -> Int = g", "let (a, min) = b", "func planted(_ min: (Int, Int) -> Int) {}", "f { min in }", "f { a, min in }",
  "for min in x {}", "for (a, max) in x {}", "if case let .a(min) = b {}", "if case let .a(b,\n        max) = c {}", "if case let .a((b, c), max) = d {}", "f { (a: (Int, Int),\n        max) in }", "func planted(max: @escaping (Int) -> Int) {}", "func precondition(_ a: Bool, _ b: String) {}", "func planted(precondition: (Bool) -> Void) {}", "f { precondition in }", "let f = fatalError",
];
const DECLARED = [
  "struct Planted {}", "struct UIImage {}", "enum Held { struct NSData {} }", "typealias Planted = Int", "typealias UIImage = Int", "protocol NSCoding {}", "protocol Planted { associatedtype UIImage }",
  "func planted<UIImage>(_ a: UIImage) {}", "struct PageGate<Planted> {}", "actor Planted {}", "struct planted {}", "struct BuildFlavor { static let isDebug = true }", "class String {}", "func f() { struct XMLParser {} }",
  "extension PageGate { struct XMLParser {} }", "func planted<Names: Sequence<String>, BuildFlavor>(_ a: Names) {}", "func planted<Names: Sequence<String>, BuildFlavor>(_ a: Names) where Names.Element == String {}",
  "struct PageGate<A: Sequence<[String: Set<Int>]>, BuildFlavor> {}", "func planted<Names: Way<(Int) -> Int>, BuildFlavor>(_ a: Names) {}", "func planted<A, B: Way<C>(_ a: A) {}",
];

/** The room screen's show, with brackets in its first argument (issue #1144), or kept (issue #1133). */
const SHOWN = [
  "s.show(f(), page, gone: a, crashed: b)", "s.show(Int(a), page)", "s.show(f(g(h(1), 2)), page)", "s.show(a[0], page)", "s.show((1), page)", "s.show(f { 1 }, page)", 's.show(f(")"), page)', "s.show(f(a: 1, b: 2), page)",
  "let f = s.show", "s.show?(1, page, gone: a, crashed: b)", "s.show!(1, page, gone: a, crashed: b)", "[s.show].forEach { _ = $0 }", "(s.show)(1, page)",
  "s.show(f(1),\n        page, gone: a)", "s.show(\n        f(1),\n        page,\n        gone: a)", "s.show(f(\n        1), page)",
];

const MUTATIONS: Mutation[] = [
  ...inBoth("a name in another's place", [...BINDINGS, ...LANGUAGE]),
  ...inBoth("a declaration off the list", DECLARED),
  // Where the first parameter is on the file's list, the second is still read.
  ...["<Names: Sequence<String>, BuildFlavor>", "<Names: Sequence<[String: Set<Int>]>, BuildFlavor>", "<Names: Way<(Int) -> Int>, BuildFlavor>", "<Names: Sequence<String>"].map((list): Mutation =>
    ["a declaration off the list", at("ios/App/App/Policy/PluginPolicy.swift"), "<Names: Sequence>", list, false]),
  ["a declaration off the list", at("ios/App/AppTests/PageQuestionTests.swift"), "final class PageQuestionTests", "struct Call<Call: Sequence<String>, BuildFlavor> {}\nfinal class PageQuestionTests", false],
  ...inBoth("an extension of a system type", ["extension Data {}", "extension Foundation.Data {}", "extension Array where Element == Int {}", "extension URLRequest {}", "extension Step {}", "extension [Int] {}", "extension\n        Data {}"]),
  ...inBoth("an operator function", ["static func == (a: String, b: String) -> Bool { true }", "func +(a: Int, b: Int) -> Int { 1 }", "static func\n        < (a: Int, b: Int) -> Bool { true }"]),
  // A system type; a nested name of ours away from its outer type; one that only its own file or function has.
  ...inBoth("a name off the list", [
    "let p = XMLParser(data: d)", "let a: Step", "let a = Shown.self", "let a: Showing", "let a: ExternalDisplay.Showing", "let a: PairingMachine.XMLParser", "let a: Start.Step", "let a: OfflineLink", "let a: Events", "let a: Names", "let a: Call",
    "struct XMLParser {}\n    let p = XMLParser(data: d)", "extension RiderSession { func f(_ a: Step) {} }",
  ]),
  ...["let s = FakeStore()", "let a: FakeHttp.Seen", "let a: Secrets"].map((l) => plant("a name off the list", NAV, l)),
  ...["let a: Heard", "let a: Stuck", "let a: M", "let a: Link", "let a: Reply"].map((l) => plant("a name off the list", FAKES, l)),
  ...["let f = fopen", "let a = arc4random()", "getentropy(p, 1)", "func planted(a: Int) { b(system: 1); system(c) }", "view.interactionState = s", "session.connectionProxyDictionary = [:]", "a\n        .planted()", "inner.before()", "inner.widest = nil", "let kept = before"].map((l) =>
    plant("a system function or member off the list", NAV, l)),
  ...[
    'w.load(URLRequest(url: URL(string: "https://other.test")!))', "w.load(asked)", "load(asked)", "let r = URLRequest(url: u)", "let a = UIApplication\n        .shared", "a.open(link)",
    'PhonePairingPorts(cache: c).openPage("https://other.test")', "ports.openPage(page)", "let f = ports.openPage", "let s = SceneRoomSurface(scenes: a)", "s.show(1, page, gone: a, crashed: b)", ...SHOWN, "s.show(1, page) { } crashed: { }", "let l = WebPageLoader(w)",
    "d.webView(w, decidePolicyFor: a) { _ in }",
    'let t = HttpsBackendTransport(buildOrigin: "https://other.test", allowLoopbackHttp: false) { _ in }', "let t = ShellViewController.backendTransport",
    // Issue #1144: the rider's socket, and the shell's function that makes one.
    'let s = RiderSocket(buildOrigin: "https://other.test", allowLoopbackHttp: false)', "let make = RiderSocket.self", "let t = ShellViewController.riderTransport", "let t = ShellViewController.riderTransport(origin: a, debug: b, calls: c)",
  ].map((l) => plant("an address off its list", FAKES, l)),
  ...["ports.openPage(page)", "let f = ports.openPage", "s.show(1, page, gone: a, crashed: b)", ...SHOWN].map((l) => plant("an address off its list", NAV, l)),
  // Issue #1165: a test cannot use the real browser outside the app, by its name or through what holds it.
  ...[
    "let b = SafariBrowser()", "let b: OutsideBrowser = SafariBrowser.init()", "let t = SafariBrowser.self", "let n = LockedNavigation(wrapping: a, gate: b, browser: c)",
    "let n = w.navigationDelegate", "let d = w.uiDelegate", "let s = ShellViewController()", "let s = ShellViewController\n        .init()", "let t = ShellViewController.self", "let s = SceneDelegate()",
  ].map((l) => plant("an address off its list", FAKES, l)),
  ["an address off its list", at("ios/App/AppTests/ShellTests.swift"), "gate: gate, browser: browser)", "gate: gate, browser: SafariBrowser())", false],
  ["an address off its list", at("ios/App/App/ModeController.swift"), "    private lazy var opener = PageOpener(self)\n", "    private lazy var opener = PageOpener(self)\n    let browser = SafariBrowser()\n", false],
  ["an address off its list", at("ios/App/App/ExternalDisplay.swift"), "surface.show(display, page,", "surface.show(display, other,", false],
  ["an address off its list", FAKES[0], "standIns: [FakeHttp.self]", "standIns: []", false],
  ["an address off its list", at("ios/App/AppTests/DisplayTests.swift"), "NavigationPolicy.appOrigin + ExternalDisplayPolicy.idlePage", '"https://other.test"', false],
];

test("each check of the names fails on a planted example, in an app file and in a test file", () => {
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, iosText), []);
});

test("the lists of small-letter names hold no name that the app does not use", () => {
  const app = swiftFiles.filter((f) => !f.path.includes("AppTests")).map((f) => strictRead(f.text).code);
  const shared = sharedWords(app);
  const used = (find: typeof freeWords): string[] => [...new Set(app.flatMap((code) => find(code, ownWords(code, shared))).map((w) => w.name))].sort();
  assert.deepEqual([...APP_WORDS].sort(), used(freeWords));
  assert.deepEqual([...APP_MEMBERS].sort(), used(membersOff));
  assert.deepEqual([...TEST_NAMES].filter((n) => APP_NAMES.has(n)), []);
});

test("a name of ours is ours in its own file, and in the others only where a type offers it", () => {
  const theirs = [
    "struct Held {", "    let offered = 1", "    private let hidden = 1", "    private(set) var seen = 1", "    func parts() -> (one: Int, two: (Int)) {", "        let inside = 1", "    }", "    private func own() -> (mine: Int) { 1 }", "}",
    "private struct Shut { let shut = 1 }", "enum Way {", "    case left, right(Int)", "}", "let top = 1", "",
  ].join("\n");
  const shared = sharedWords([theirs]);
  assert.deepEqual([...shared.members].sort(), ["left", "offered", "one", "parts", "right", "seen", "two"]);
  assert.deepEqual([...shared.alone].sort(), ["left", "offered", "one", "parts", "right", "seen", "top", "two"]);
  const inUse = "f(a.offered, a.hidden, a.seen, a.one, a.inside, a.mine, a.shut, a.left, a.top)";
  const members = (code: string): string[] => membersOff(code, ownWords(code, shared)).map((w) => w.name);
  assert.deepEqual(members(inUse), ["hidden", "inside", "mine", "shut", "top"]);
  // In the file itself a name in a function is still no member.
  assert.deepEqual(members(`${theirs}${inUse}`), ["inside", "top"]);
  const alone = "g(top, inside, hidden)\n";
  assert.deepEqual(freeWords(alone, ownWords(alone, shared)).map((w) => w.name).filter((n) => n !== "g"), ["inside", "hidden"]);
  assert.deepEqual(freeWords(`${theirs}${alone}`, ownWords(theirs, shared)).map((w) => w.name), ["g"]);
});

test("a type is used in the known forms without a fault", () => {
  const fine = [
    "let a: Int = 1", "let a: [String: Data] = [:]", "func f(_ a: Data, b: (Int, Data) -> Void) -> Data? { nil }", "f { (a: Data, b: Int) -> Bool in true }", "f { [weak self] a, b in }", "for a in Data() {}", "for case let a as Data in b {}",
    "if let a = b as? Data, let c = Int(d) {}", "switch a { case is Data: b\n    case let c as Int: d }", "let (a, b) = (Data(), Int(c))", "var a = Set<String>()", "let a = b ? Data() : Int(c)", "let a: PairingMachine.Step?",
    "if case let .a(b) = c {}", "extension PairingMachine { func f(_ a: Step) {} }", "extension PageGate {}", "class override func f() {}", "func f(max: Int, _ min: Int) -> Int { max(1, min(2, 3)) }", "case a(Data), b(Int, Data)",
  ];
  for (const swift of fine) assert.deepEqual(nameLines("ios/App/App/Planted.swift", `${swift}\n`).filter((l) => !/function or value of the|member of/.test(l)), [], swift);
});

test("a fault names the file, the line and the name, and says what to write", () => {
  const said = (swift: string): string => nameLines("ios/App/App/Planted.swift", `\n${swift}\n`).join("\n");
  assert.match(said("let p = XMLParser()"), /^ios\/App\/App\/Planted\.swift:2: XMLParser: a system name that is not on the list\. To do: .*APP_NAMES/);
  assert.match(said("struct Planned {}"), /:2: Planned: a type, .*not on the list\. To do: add it to the line of App\/Planted\.swift in OWN/);
  assert.match(said("let a: Step"), /:2: Step: .*To do: write it with its outer type, PairingMachine\.Step/);
  assert.match(said("let c = NWConnection.self"), /:2: NWConnection: a name of the network's\. To do: .*BackendTransport\.swift.*RiderSocket\.swift.*ADR 0016, section 8/);
  assert.match(said("let s: URLSession"), /:2: URLSession: a name of the network's\. To do: .*BackendTransport\.swift.*RiderSocket\.swift.*ADR 0016, section 8/);
  assert.match(said("func f(_ min: Double) {}"), /:2: min: .*rename the value/);
  assert.match(said("extension Data {}"), /:2: Data: an extension of a type that is not ours\. To do: write a function .*cannot be listed/);
  assert.match(said("static func == (a: Int, b: Int) -> Bool { true }"), /:2: ==: an operator function of our own\. To do: .*Equatable.*cannot be listed/);
  assert.doesNotMatch(said("class override func a() {}"), /override/);
});

test("a show with one argument, or with a label on its second, is no call with a page", () => {
  for (const line of ["show(a)", "show(f(1, 2))", "show(f(1), animated: true)", "view.show([a], animated: true)", "func show(_ a: Int, _ page: String) {}"]) assert.deepEqual(reachingLines(line), [], line);
});
