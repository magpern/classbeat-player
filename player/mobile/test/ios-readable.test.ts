// The guard before the iOS guards (issue #1152, ADR 0016 section 8): no Swift file of the app or its
// tests holds syntax they could misread, or a loading or opening method out of their sight. Each
// case here is shown to fail in an app file and in a test file.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { cannotRead, EXCEPTIONS, unreadable } from "./ios-readable.ts";
import { iosText, swiftFiles } from "./ios-sources.ts";
import { swiftCode } from "./swift-lex.ts";
import { strictRead } from "./swift-strict.ts";

const at = (path: string): string => join(...path.split("/"));
/** Where each case is planted: an app file and a test file, each after a line of its own. */
const PLACES = [
  [at("ios/App/App/LockedNavigation.swift"), "    private let inner: WebViewDelegationHandler\n"],
  [at("ios/App/AppTests/FakeHttp.swift"), "import XCTest\n"],
] as const;

test("the Swift files of the app and its tests meet no refusal", () => {
  assert.ok(swiftFiles.some((f) => f.path.includes("AppTests")) && swiftFiles.length > 60);
  assert.deepEqual(swiftFiles.flatMap((f) => unreadable(f.path, f.text)), []);
});

test("the two readers find the same code in every file", () => {
  const bare = (code: string): string => code.replace(/\s+/g, "");
  for (const f of swiftFiles) assert.equal(bare(strictRead(f.text).code), bare(swiftCode(f.text)), f.path);
});

/** Each case: what the refusal says, and the Swift that must meet it. */
const CASES: ReadonlyArray<[says: RegExp, swift: string]> = [
  // Regex literals.
  [/extended regex/, 'let r = #/a"b/#'],
  [/extended regex/, "let r = ##/a/b/##"],
  [/extended regex/, "let r = #/\n  a # b\n/#"],
  [/slash that may open/, 'let r = /a"b/'],
  [/slash that may open/, "let r = f(/a/)"],
  [/slash that may open/, "let r = 6 /a/ b"],
  [/slash that may open/, "let r = f(/)"],
  [/slash that may open/, 'let s = "\\(f(/a/))"'],
  // Raw strings beyond #"…"#.
  [/raw string/, 'let s = #"""#'],
  [/raw string/, 'let s = #"""\n  a\n  """#'],
  [/raw string/, 'let s = ##"a"##'],
  [/raw string/, 'let s = ##"a"# b"##'],
  [/raw string/, 'let s = #"a"""#'],
  // Other strings.
  [/opens in the middle/, 'let s = """a\n  """'],
  [/closes in the middle/, 'let s = """\n  a"""'],
  [/does not end/, 'let s = "a\n"'],
  [/backslash/, 'let s = """\n  a\\\n  b\n  """'],
  [/backslash/, 'let s = "\\q"'],
  [/spells an ASCII/, 'let s = "\\u{41}"'],
  [/spells an ASCII/, 'let s = #"\\#u{0041}"#'],
  [/escape for a letter/, 'let s = "\\u{FF41}"'],
  [/escape for a letter/, 'let s = "\\u{200B}"'],
  [/letter beyond ASCII/, 'let s = "\u0430"'],
  [/letter beyond ASCII/, 'let s = "\uff0f"'],
  [/interpolation/, 'let s = "\\(a // b)"\n)"'],
  [/interpolation/, 'let s = "\\(\n  a)"'],
  [/interpolation/, 'let s = "\\("""\n  a\n  """)"'],
  [/interpolation/, 'let s = """\n  \\(a\n  )\n  """'],
  // Comments, characters, names and macros.
  [/block comment/, "let a = 1 /* b */"],
  [/block comment/, "/* a /* b */ c */ let d = 1"],
  [/block comment/, 'let s = "/*"'],
  [/block comment/, 'let s = "\\(a /* ) */)"'],
  [/invisible/, "let a\u200b = 1"],
  [/invisible/, "// a \u202e b"],
  [/invisible/, "// a\rlet b = 1"],
  [/invisible/, "let\ta = 1"],
  [/beyond ASCII in code/, "let \u0430 = 1"],
  [/beyond ASCII in code/, "let a\u00a0= 1"],
  [/single quote/, "let s = 'a'"],
  [/backticks/, "let `class` = 1"],
  [/backticks/, "let f = w.`load`(r)"],
  [/backticks/, "func `a b`() {}"],
  [/operator of our own/, "prefix operator +++"],
  [/operator of our own/, "precedencegroup Planted {}"],
  [/dot apart/, "let a = w.\n        b"],
  [/dot apart/, "let a = w . b"],
  [/#if/, "#if DEBUG\n    let a = 1\n    #endif"],
  [/#if/, "#if compiler(<4)\n    let a = 1\n    #endif"],
  [/#Planted/, "let a = #Planted(1)"],
  [/#URL/, 'let a = #URL("x")'],
  [/@Planted/, "@Planted var a = 1"],
  [/@_silgen_name/, '@_silgen_name("a") func a()'],
  // A loading or opening method kept for later, handed on, or called over several lines.
  [/load: .*kept/, "func planted(_ w: WKWebView) { let f = w.load; _ = f }"],
  [/load: .*kept/, "func planted(_ w: WKWebView?) { let f = w?.load; _ = f }"],
  [/load: .*kept/, "func planted(_ w: WKWebView) { let f = w\n        .load\n        _ = f }"],
  [/load: .*kept/, `func planted(_ w: WKWebView) { let f = w${" ".repeat(300)}.load; _ = f }`],
  [/load: .*kept/, "func planted(_ w: WKWebView) { later((w.load)) }"],
  [/load: .*kept/, "func planted(_ w: WKWebView) { switch w.load { case let f: _ = f } }"],
  [/load: .*kept/, "func planted(_ w: WKWebView) { let f = w.load(_:); _ = f }"],
  [/load: .*kept/, "func planted(_ w: WKWebView) { w.load (r) }"],
  [/load: .*kept/, "func planted() { let f = load; _ = f }"],
  [/load: .*kept/, "let f = WKWebView.load"],
  [/load: .*kept/, 'let s = "\\(w.load)"'],
  [/open: .*kept/, "let f = UIApplication.open(_:options:completionHandler:)"],
  [/open: .*kept/, "func planted(_ a: UIApplication) { [a.open].forEach { _ = $0 } }"],
  [/open: .*split/, "func planted(_ a: UIApplication) { a.open(link,\n        options: [:]) }"],
  [/open: .*split/, "func planted(_ a: UIApplication) { a.open(\n        link, options: [:]\n    ) }"],
  [/open: .*split/, "func planted(_ a: UIApplication) { a.open(link, options: [:], completionHandler: { _ in\n    }) }"],
  [/load: .*split/, "func planted(_ w: WKWebView) { w.load(\n        r) }"],
  [/openPage: .*kept/, "func planted(_ p: PairingPorts?) { _ = p?.openPage?(a) }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { let f = s.show; _ = f }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { let f = s.show(_:_:gone:crashed:); _ = f }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { [s.show].forEach { _ = $0 } }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { later((s.show)) }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { s.show?(1, page, gone: a, crashed: b) }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { s.show!(1, page, gone: a, crashed: b) }"],
  [/show: .*kept/, "func planted(_ s: RoomSurface) { s.show (1, page, gone: a, crashed: b) }"],
  [/show: .*split/, "func planted(_ s: RoomSurface) { s.show(1,\n        page, gone: a, crashed: b) }"],
  [/init: .*kept/, "let make = String.init"],
  [/init: .*split/, 'let u = String.init(\n        "x")'],
  // Made without a type's name beside it.
  ...[
    "let make = type(of: known).init", 'let u = known ?? .init(\n        string: "x")', "return .init(frame: .zero, configuration: configuration)", "let w: UIView = .init(frame: .zero)",
    "let w: UIView =\n        .init(frame: .zero)", "_ = type(of: w).init(frame: .zero)", "label.attributedText = try? .init(data: d, options: [:], documentAttributes: nil)",
    "button.setImage(.init(data: d), for: .normal)", "_ = UIView.self.init(frame: .zero)", "_ = kind.init(frame: .zero)", "_ = Self.init()", "_ = [String].init()", "_ = String?.init(nil)", "f(\n        .init(a)\n    )",
    "let all: [UIView] = [.init()]", "func planted(_ a: UIView = .init()) {}", "{ .init(a) }()", "let a = b ? .init(c) : d", 'let s = "\\(.init(a))"',
  ].map((swift): [RegExp, string] => [/init: made without the name of its type/, swift]),
];

test("each refusal fails on a planted example, in an app file and in a test file, and says what to do", () => {
  const checks = new Map<string, Check>(CASES.map(([says]) => [`${says}`, (path, text) => cannotRead(path, text) && unreadable(path, text).some((l) => says.test(l))]));
  const mutations = CASES.flatMap(([says, swift]) => PLACES.map(([path, line]): Mutation => [`${says}`, path, line, `${line}    ${swift.replaceAll("$", "$$$$")}\n`, false]));
  assert.deepEqual(mutationGaps(mutations, checks, iosText), []);
  for (const [, path, from, to] of mutations) {
    for (const l of unreadable(path, iosText(path).replace(from, to))) assert.match(l, /^ios\/App\/\w+\/\w+\.swift:\d+: .+\. To do: .+; .+\. Line: /);
  }
});

test("what the guards can read is let through", () => {
  const fine = [
    "let a = b / c // a /b/ comment", 'let s = "https://a.test/b/c"', 'let s = #"^\\d\\. "#', 'let s = #"{"a":"\\#(b)"}"#', 'let s = "\\(f("a)", b: (1)))"',
    'let s = """\n  a "b" \\(c)\n  """', 'let s = "\u25cf \\u{25CF} \u2013"', "let r = 0...3", "let k: [Way] = [.open, a ? .load : .refuse]", "case .load where a:",
    "func load(\n        _ path: String\n    ) {}", "store.load()", "a.open(b) { _ in\n    }", "if #available(iOS 16.4, *) {}", "@objc func a() {}", "init(\n        a: Int\n    ) {}", "self.init(a: 1)", "func show(_ a: Int, _ page: String) {}", "view.show(a) { b in\n    }", "let k: Way = .show", "super.init(frame: a)", "let a = String.init(b)",
    "a\n        .b()",
  ];
  for (const swift of fine) assert.deepEqual(unreadable("a.swift", `${swift}\n`), [], swift);
});

test("an exception is one exact line of one file, still there and still needed", () => {
  for (const [path, lines] of Object.entries(EXCEPTIONS)) {
    const own = iosText(at(path));
    assert.equal(new Set(lines).size, lines.length, path);
    for (const line of lines) {
      assert.ok(own.split("\n").some((l) => l.trim() === line), `${path}: ${line}`);
      assert.ok(unreadable("ios/App/App/Another.swift", `${line}\n`).length > 0, `${path} does not need: ${line}`);
      assert.ok(unreadable(at(path), `${own}\n${line} // changed\n`).length > 0, `${path}: a changed line passes: ${line}`);
    }
  }
});

test("nothing is read after a place the reader cannot be sure of, and no exception helps there", () => {
  const { refusals, code } = strictRead('let a = /b"/\nlet c = 1\n');
  assert.deepEqual(refusals.map((r) => r.listable), [false]);
  assert.doesNotMatch(code, /\bc\b/);
  assert.match(unreadable("a.swift", 'let a = /b"/\n')[0]!, /this cannot be listed/);
});
