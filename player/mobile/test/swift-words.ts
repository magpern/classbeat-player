// The names in small letters in Swift code (issue #1152): what a file uses from the system without a
// type's name beside it, a C function (`word(`) or a member of something (`.word`). Pure: the code of a
// file (strictRead in swift-strict.ts).
import { closing } from "./swift-names.ts";
import { scopes } from "./swift-scopes.ts";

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

/** What the app declares in small letters, as one file may use it. */
export interface OwnWords {
  /** What may stand alone. */
  readonly alone: ReadonlySet<string>;
  /** What may stand after a dot. */
  readonly members: ReadonlySet<string>;
}
interface Offered {
  readonly name: string;
  /** Declared right inside a type or an extension, or a label of a tuple; a name in a function or at the top of the file is no member. */
  readonly member: boolean;
  /** Another file may use it: a member or a name at the top, neither it nor its type `private` or `fileprivate`. */
  readonly shared: boolean;
}

/** The functions, values and cases that a file declares, and the labels of the tuples they give or hold. */
function offered(code: string): Offered[] {
  const bodies = new Map(scopes(code).bodies.map((b) => [b.from, b]));
  const found: Array<{ names: string[]; at: number; label?: true }> = [];
  for (const m of code.matchAll(/(?<![\w$.])(?:func|let|var)\s+([a-z_]\w*)/g)) found.push({ names: [m[1]!], at: m.index });
  for (const m of code.matchAll(/(?<![\w$.])case\s+([a-z]\w*(?:\([^)]*\))?(?:,\s*[a-z]\w*(?:\([^)]*\))?)*)\s*(?:\n|=)/g)) found.push({ names: m[1]!.replace(/\([^)]*\)/g, "").split(",").map((n) => n.trim()), at: m.index });
  for (const m of code.matchAll(/(?:->|(?<![\w$.])(?:let|var)\s+\w+\s*:)\s*(?=\()/g)) {
    const from = m.index + m[0].length;
    found.push({ names: [...code.slice(from, closing(code, from)).matchAll(/[(,]\s*([a-z]\w*)\s*:/g)].map((l) => l[1]!), at: m.index, label: true });
  }
  found.sort((a, b) => a.at - b.at);
  const open: number[] = [];
  let i = 0;
  return found.flatMap(({ names, at, label }) => {
    for (; i < at; i++) {
      if (code[i] === "{") open.push(i);
      else if (code[i] === "}") open.pop();
    }
    const type = bodies.get(open.at(-1) ?? -1);
    // The words before it, back to the end of the declaration before: `private(set)` hides the setter alone.
    const hidden = type?.hidden || /\b(?:private|fileprivate)\b(?!\()[^;{}=]*$/.test(code.slice(code.lastIndexOf("\n", at) + 1, at));
    return names.map((name) => ({ name, member: label || type !== undefined, shared: !hidden && (type !== undefined || open.length === 0) }));
  });
}

/** What the app's files offer each other. */
export function sharedWords(codes: readonly string[]): OwnWords {
  const all = codes.flatMap(offered).filter((o) => o.shared);
  return { alone: new Set(all.map((o) => o.name)), members: new Set(all.filter((o) => o.member).map((o) => o.name)) };
}

/** What one file may use: its own names and what the others offer. */
export function ownWords(code: string, shared: OwnWords): OwnWords {
  const here = offered(code);
  return {
    alone: new Set([...shared.alone, ...here.map((o) => o.name)]),
    members: new Set([...shared.members, ...here.filter((o) => o.member).map((o) => o.name)]),
  };
}

/** What one file binds: parameters, values taken out of a pattern, closure parameters and loop variables. */
function boundHere(code: string): Set<string> {
  const out = new Set<string>();
  const words = (part: string): void => void [...part.matchAll(/[a-z_]\w*/g)].forEach((m) => out.add(m[0]));
  for (const m of code.matchAll(/(?<![\w$.])(?:func|let|var)\s+([a-z_]\w*)/g)) out.add(m[1]!);
  // The second and later ones of `let a = 1, b = 2`.
  for (const m of code.matchAll(/,\s*([a-z_]\w*)\s*=(?!=)/g)) out.add(m[1]!);
  // A parameter: `name: Type`. A label in a call is no parameter.
  for (const m of code.matchAll(/[(,]\s*(?:[a-z_]\w*\s+)?([a-z_]\w*)\s*:\s*(?:@\w+\s+|inout\s+|any\s+|some\s+)*[A-Z([]/g)) out.add(m[1]!);
  for (const m of code.matchAll(/(?<![\w$.])(?:let|var)\b[\w\s.?]*\(([^)]*)\)/g)) words(m[1]!);
  for (const m of code.matchAll(/(?:\{\s*(?:\[[^\]]*\]\s*)?|(?<![\w$.])for\s+)\(?([\w\s,]*)\)?\s*(?:->\s*\S+\s+)?in\b/g)) words(m[1]!);
  return out;
}

/** A label, or the outer name of a parameter with two: it names nothing outside its own brackets. */
const LABEL = /^\w+(?:\s+[a-z_]\w*)?\s*:/;
const isLabel = (code: string, at: number): boolean => LABEL.test(code.slice(at, at + 200)) && /[(,]\s*$/.test(code.slice(Math.max(0, at - 200), at));

/** The names that stand alone and are neither bound in the file nor ours there. */
export function freeWords(code: string, own: OwnWords): Word[] {
  const bound = boundHere(code);
  return [...code.matchAll(/(?<![\w$#@]|\.\s*)[a-z_]\w*/g)].map((m) => ({ name: m[0], at: m.index })).filter((w) => !KEYWORDS.has(w.name) && !bound.has(w.name) && !own.alone.has(w.name) && !isLabel(code, w.at));
}

/** The names after a dot that are no member of ours there. A name that a type of ours offers is taken for ours
 * after any dot: what stands before the dot is not read. */
export function membersOff(code: string, own: OwnWords): Word[] {
  return [...code.matchAll(/(?<=\.\s*)[a-z_]\w*/g)].map((m) => ({ name: m[0], at: m.index })).filter((w) => !own.members.has(w.name));
}
