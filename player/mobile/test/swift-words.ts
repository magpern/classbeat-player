// The names in small letters in Swift code (issue #1152): what a file uses from the system without a
// type's name beside it, a C function (`word(`) or a member of something (`.word`). Pure: the code of a
// file (strictRead in swift-strict.ts).

export interface Word {
  readonly name: string;
  readonly at: number;
}

const KEYWORDS = new Set(
  (
    "_ actor any as associatedtype async available await break case catch class continue convenience default defer deinit didSet discardableResult do else enum " +
    "escaping extension fallthrough false fileprivate filePath final for func get guard if import in iOS indirect infix init inout internal is lazy let line main mutating nil " +
    "nonisolated objc open optional override postfix prefix private protocol public repeat required rethrows return selector self set some static struct subscript super " +
    "switch testable throw throws true try typealias unowned var weak where while willSet"
  ).split(" "),
);

/** The functions, values and cases that these files declare, whatever they are a member of. */
export function ownWords(codes: readonly string[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const code of codes) {
    for (const m of code.matchAll(/(?<![\w$.])(?:func|let|var)\s+([a-z_]\w*)/g)) out.add(m[1]!);
    for (const m of code.matchAll(/(?<![\w$.])case\s+([a-z]\w*(?:\([^)]*\))?(?:,\s*[a-z]\w*(?:\([^)]*\))?)*)\s*(?:\n|=)/g)) for (const n of m[1]!.replace(/\([^)]*\)/g, "").split(",")) out.add(n.trim());
  }
  return out;
}

/** What one file binds: parameters, values taken out of a pattern, closure parameters and loop variables. */
function boundHere(code: string): Set<string> {
  const out = new Set<string>();
  const words = (part: string): void => void [...part.matchAll(/[a-z_]\w*/g)].forEach((m) => out.add(m[0]));
  for (const m of code.matchAll(/(?<![\w$.])(?:func|let|var)\s+([a-z_]\w*)/g)) out.add(m[1]!);
  // A parameter: `name: Type`. A label in a call is no parameter.
  for (const m of code.matchAll(/[(,]\s*(?:[a-z_]\w*\s+)?([a-z_]\w*)\s*:\s*(?:@\w+\s+|inout\s+|any\s+|some\s+)*[A-Z([]/g)) out.add(m[1]!);
  for (const m of code.matchAll(/(?<![\w$.])(?:let|var)\b[\w\s.?]*\(([^)]*)\)/g)) words(m[1]!);
  for (const m of code.matchAll(/(?:\{\s*(?:\[[^\]]*\]\s*)?|(?<![\w$.])for\s+)\(?([\w\s,]*)\)?\s*(?:->\s*\S+\s+)?in\b/g)) words(m[1]!);
  return out;
}

/** A label, or the outer name of a parameter with two: it names nothing outside its own brackets. */
const LABEL = /^\w+(?:\s+[a-z_]\w*)?\s*:/;
const isLabel = (code: string, at: number): boolean => LABEL.test(code.slice(at, at + 200)) && /[(,]\s*$/.test(code.slice(Math.max(0, at - 200), at));

/** The names that stand alone and are neither bound in the file nor declared anywhere of ours. */
export function freeWords(code: string, own: ReadonlySet<string>): Word[] {
  const bound = boundHere(code);
  return [...code.matchAll(/(?<![\w$#@]|\.\s*)[a-z_]\w*/g)].map((m) => ({ name: m[0], at: m.index })).filter((w) => !KEYWORDS.has(w.name) && !bound.has(w.name) && !own.has(w.name) && !isLabel(code, w.at));
}

/** The names after a dot that nothing of ours declares. */
export function membersOff(code: string, own: ReadonlySet<string>): Word[] {
  return [...code.matchAll(/(?<=\.\s*)[a-z_]\w*/g)].map((m) => ({ name: m[0], at: m.index })).filter((w) => !own.has(w.name));
}
