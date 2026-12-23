// What a Swift file declares and where each name means that declaration (issue #1152): a nested type's
// name means it inside its outer type, written plainly, and elsewhere only as `Outer.Name`; anywhere
// else the same name is the system's. Pure: the code of a file (strictRead in swift-strict.ts).
import { closing } from "./swift-names.ts";

export interface Declared {
  readonly name: string;
  readonly at: number;
  /** The type it is declared in, and that one's own outer types with dots between; empty at the top of the file. */
  readonly outer: string;
  /** Inside a function, or a generic parameter of one: it means this only between these two places. */
  readonly within?: readonly [from: number, to: number];
  /** `private` or `fileprivate`: nothing outside the file sees it. */
  readonly hidden: boolean;
  /** For an alias of one name: that name. */
  readonly alias?: string;
}
/** The inside of a type or of an extension of it. */
interface Body {
  readonly type: string;
  readonly from: number;
  readonly to: number;
  readonly hidden: boolean;
}
export interface Scopes {
  readonly declared: readonly Declared[];
  readonly bodies: readonly Body[];
  readonly extensions: ReadonlyArray<{ name: string; at: number }>;
}

/** A member's own keyword after `class` makes it no type: `class override func`. */
const MEMBER = /^(?:\s*\b(?:override|final|private|fileprivate|internal|public|open|static|required|convenience|dynamic|optional|nonisolated)\b)*\s*\b(?:func|var|let|subscript|init)\b/;
const HEAD = /(?<![\w$.])(class|struct|enum|protocol|actor|extension|typealias|associatedtype|func|init|subscript)\b/g;

export function scopes(code: string): Scopes {
  const src = code.replace(/\bimport\s+[^\n;]+/g, (m) => " ".repeat(m.length));
  const declared: Declared[] = [];
  const bodies: Body[] = [];
  const extensions: Array<{ name: string; at: number }> = [];
  /** The braces right around a place: a type's, or a function's or an accessor's. */
  const enclosing = (at: number): { from: number; to: number } | undefined => {
    let depth = 0;
    for (let i = at - 1; i >= 0; i--) {
      if (src[i] === "}") depth++;
      else if (src[i] === "{" && depth-- === 0) return { from: i, to: closing(src, i) };
    }
    return undefined;
  };
  for (const m of src.matchAll(HEAD)) {
    const kind = m[1]!;
    const rest = src.slice(m.index + kind.length);
    if (kind === "class" && MEMBER.test(rest)) continue;
    const isMember = kind === "func" || kind === "init" || kind === "subscript";
    const head = isMember ? /^[?!]?\s*(\S*?)\s*(?=[<(])/.exec(rest) : kind === "extension" ? /^\s+([\w.]+|[^\s{]+)/.exec(rest) : /^\s+([\w.]+)/.exec(rest);
    if (!head) continue;
    const at = m.index + kind.length + head[0].length - (isMember ? 0 : head[1]!.length);
    const block = enclosing(m.index);
    const inType = block && bodies.find((b) => b.from === block.from);
    const outer = inType?.type ?? "";
    const hidden = inType?.hidden || /\b(?:private|fileprivate)\b(?!\()[\s\w@]*$/.test(src.slice(src.lastIndexOf("\n", m.index) + 1, m.index)) || /\b(?:private|fileprivate)\s+(?:(?:final|indirect)\s+)*$/.test(src.slice(0, m.index).slice(-2000));
    const within = block && !inType ? ([block.from, block.to] as const) : undefined;
    const name = head[1]!;
    const generic = /^\s*</.exec(src.slice(m.index + kind.length + head[0].length));
    const from = m.index + kind.length + head[0].length;
    const open = kind === "typealias" || kind === "associatedtype" ? -1 : bodyAt(src, from);
    const end = open < 0 ? lineEnd(src, from) : closing(src, open);
    if (kind === "extension") extensions.push({ name, at });
    else if (!isMember) {
      const alias = kind === "typealias" ? /^\s*=\s*([\w.]+)\s*(?:\n|;|\}|$)/.exec(src.slice(from))?.[1] : undefined;
      declared.push({ name, at, outer, hidden, ...(within && { within }), ...(alias !== undefined && { alias }) });
    }
    const type = kind === "extension" ? name : outer ? `${outer}.${name}` : name;
    if (!isMember && open >= 0) bodies.push({ type, from: open, to: end, hidden });
    if (generic) {
      for (const p of parameters(src, from)) declared.push({ ...p, outer: isMember ? outer : type, hidden, ...(isMember || within ? { within: [from, end] as const } : {}) });
    }
  }
  return { declared, bodies, extensions };
}

/** The brace that opens what [from] is the head of; -1 when it has none (a protocol's function). */
function bodyAt(src: string, from: number): number {
  for (let i = from; i < src.length; i++) {
    if ("([".includes(src[i]!)) i = closing(src, i);
    else if (src[i] === "{") return i;
    else if (src[i] === "}" || src[i] === ";") return -1;
    else if (src[i] === "\n" && /^\s*(?:$|[@}]|(?:func|var|let|case|init|deinit|subscript|static|mutating|nonmutating|private|fileprivate|internal|public|open|override|required|convenience|lazy|weak|unowned|final|indirect|associatedtype|typealias|struct|class|enum|protocol|actor|extension)\b)/.test(src.slice(i, i + 200))) return -1;
  }
  return -1;
}
const lineEnd = (src: string, from: number): number => (src.indexOf("\n", from) + src.length + 1) % (src.length + 1);

/** The names in `<A: P<Q, R>, B>`, read to the `>` that closes the list. A part that starts with no name, or a list
 * that does not close, gives a name that is on no list, so the declaration is refused. */
function parameters(src: string, from: number): Array<{ name: string; at: number }> {
  const open = src.indexOf("<", from);
  const starts = [open + 1];
  let depth = 0;
  let i = open;
  for (; i < src.length; i++) {
    if ("([{".includes(src[i]!)) i = closing(src, i);
    else if (src[i] === "<") depth++;
    else if (src[i] === ">" && src[i - 1] !== "-" && --depth === 0) break;
    else if (src[i] === "," && depth === 1) starts.push(i + 1);
  }
  const found = starts.map((at) => {
    const lead = /^\s*(?:(?:each|let)\s+)?/.exec(src.slice(at))![0].length;
    return { name: /^\w*/.exec(src.slice(at + lead))![0] || "<", at: at + lead };
  });
  return i < src.length ? found : [...found, { name: "<", at: open }];
}
