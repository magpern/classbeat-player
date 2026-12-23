// Where a name with a capital stands in Swift code (issue #1152): as a use of a type, or where it could
// be bound to something of ours. Only the forms of a use are known here; any other place counts as a
// binding. Pure: the code of a file (strictRead in swift-strict.ts), so no comments and no strings' words.

export interface Use {
  readonly name: string;
  readonly at: number;
  /** The word, `->` or mark before it and after it. */
  readonly prev: string;
  readonly next: string;
  /** It stands after a dot: `Outer.Name`. */
  readonly member: boolean;
}

const DECLARING = new Set(["class", "struct", "enum", "protocol", "actor", "typealias", "associatedtype", "extension"]);
const CASTS = new Set(["as", "is"]);
/** Words that may stand before a type or a value on the same line. Not `let`, `for`, `func`, `_` or a label. */
const BEFORE = new Set([..."any some return where in throw try await escaping else inout throws".split(" "), ...CASTS, ...DECLARING]);
const TESTING = new Set(["if", "guard", "while", "switch", "case"]);
const CARRIES = new Set([...BEFORE, ...TESTING, ..."let var func for weak unowned lazy inout _".split(" ")]);
const AFTER = new Set("in where as is throws else async".split(" "));

/** The names with a capital, but for the imports and the condition of an #if. */
export function capitals(code: string): Use[] {
  const src = code.replace(/\bimport\s+[^\n;]+|#if\s+\w+/g, (m) => " ".repeat(m.length));
  return [...src.matchAll(/(?<![\w$])[A-Z]\w*/g)].map((m) => {
    const before = src.slice(0, m.index).trimEnd();
    const after = src.slice(m.index + m[0].length);
    const back = /(\w+[?!]?|->|\S)?$/.exec(before.slice(-80))!;
    const ahead = /^(\s*)(\w+|->|==|\S)?/.exec(after)!;
    const prev = (back[1] ?? "").replace(/(?<=\w)[?!]$/, "");
    const next = ahead[2] ?? "";
    // A word on another line belongs to another statement, unless it is one that carries on to here.
    const apart = (word: string, space: string, carries: ReadonlySet<string>): boolean => /^\w/.test(word) && space.includes("\n") && !carries.has(word);
    return {
      name: m[0],
      at: m.index,
      prev: apart(prev, src.slice(before.length, m.index), CARRIES) ? "\n" : prev,
      next: apart(next, ahead[1]!, AFTER) ? "\n" : next,
      member: before.endsWith("."),
    };
  });
}

/** The index of the bracket that closes the one at [open]; the end of the text when none does. */
export function closing(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if ("([{".includes(code[i]!)) depth++;
    else if (")]}".includes(code[i]!) && --depth === 0) return i;
  }
  return code.length;
}

/** The ranges that hold patterns and nothing else: closure heads, loop variables, and what follows a `let` or a `var` in brackets. */
export function patterns(code: string): Array<{ from: number; to: number; typed: boolean }> {
  const out: Array<{ from: number; to: number; typed: boolean }> = [];
  for (const m of code.matchAll(/(?<![\w$.])in\b(?!\s*:)/g)) {
    let depth = 0;
    let i = m.index - 1;
    let loop = -1;
    for (; i >= 0; i--) {
      if (")]}".includes(code[i]!)) depth++;
      else if ("([{".includes(code[i]!) && depth-- === 0) break;
      if (depth === 0 && loop < 0 && /^for\b/.test(code.slice(i, i + 4)) && !/[\w$.]/.test(code[i - 1] ?? "")) loop = i + 3;
      if (loop >= 0) break;
    }
    out.push({ from: loop >= 0 ? loop : i + 1, to: m.index, typed: true });
  }
  for (const m of code.matchAll(/(?<![\w$.])(?:let|var)\b(?:(?!\b(?:where|as|is|in|else)\b)[\w\s.?!]|<[^()=]*?>)*\(/g)) {
    const open = m.index + m[0].length - 1;
    out.push({ from: open, to: closing(code, open), typed: false });
  }
  // The second or a later name of one `let` may be in brackets too: `let a = b, (c, d) = e`.
  for (const m of code.matchAll(/,\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const to = closing(code, open);
    if (/^\)\s*(?:=(?!=)|:)/.test(code.slice(to, to + 2000))) out.push({ from: open, to, typed: false });
  }
  for (const m of code.matchAll(/\b(?:set|willSet|didSet)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    out.push({ from: open, to: closing(code, open), typed: false });
  }
  return out;
}

/** Where a `case` gives more names after its first one: `case a, Name`, over lines and past a value given
 * with `=` too, but not in brackets. */
function laterCases(code: string): Set<number> {
  const out = new Set<number>();
  for (const m of code.matchAll(/(?<![\w$.])case\b/g)) {
    for (let i = m.index + 4; i < code.length && !/[:{};]/.test(code[i]!); i++) {
      if (code[i] === "\n" && !/(?:^case|[,=])\s*$/.test(code.slice(m.index, i)) && !/^\s*[,=]/.test(code.slice(i))) break;
      if ("([".includes(code[i]!)) i = closing(code, i);
      else out.add(i);
    }
  }
  return out;
}

/** The capitalised names that do not stand in a known form of a use. */
export function bindings(code: string, uses = capitals(code)): Use[] {
  const heads = patterns(code);
  const cases = laterCases(code);
  return uses.filter((u) => {
    if (u.member) return false;
    if (DECLARING.has(u.prev)) return false;
    const called = u.next === "." || u.next === "(";
    if (/^\w+$/.test(u.prev) && !BEFORE.has(u.prev) && !(TESTING.has(u.prev) && (u.next === "." || (called && u.prev !== "case")))) return true;
    if (u.next === ":" && !["[", "<", "where"].includes(u.prev) && !CASTS.has(u.prev)) return true;
    if (u.next === "=" && ![":", "->", "&", "any", "some"].includes(u.prev)) return true;
    if (u.next === "in" && u.prev !== "->" && !CASTS.has(u.prev)) return true;
    if (/^\w+$/.test(u.next) && !AFTER.has(u.next)) return true;
    if (called) return false;
    if (u.prev === "," && cases.has(u.at)) return true;
    return heads.some((h) => u.at > h.from && u.at < h.to && !CASTS.has(u.prev) && !(h.typed && [":", "->"].includes(u.prev)));
  });
}
