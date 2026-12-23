// Swift the iOS rule guards refuse to read (issue #1152): swift-lex.ts knows comments, plain strings,
// simple raw strings and multi-line strings, and nothing more is taught to it. The other syntax we
// know of that could make it read a file differently from the compiler is refused here. This is a reader of its
// own that stops at the first thing it cannot be sure of, so nothing after such a place is trusted.
// Pure: a text in, the refusals and the code alone out.

/** One refusal: where, what, what to do about it, and whether its line may be listed as an exception. */
export interface Refusal {
  readonly at: number;
  readonly what: string;
  readonly fix: string;
  /** False when what follows on from the line can no longer be read, so no exception can help. */
  readonly listable: boolean;
}

/** The `#` words and the attributes in use. Any other may be a macro, whose code no guard sees. */
const HASH_WORDS = new Set(["available", "selector", "filePath", "line"]);
const ATTRIBUTES = new Set(["objc", "escaping", "testable", "main", "discardableResult"]);

/** Marks refused wherever they stand, in a comment or a string too: some views know nothing of those. */
const RAW: ReadonlyArray<[re: RegExp, what: string, fix: string]> = [
  [/\/\*|\*\//g, "a block comment mark", "use // comments; in a string, put the text together from two"],
  [/#\/|\/#/g, "an extended regex literal mark", "use NSRegularExpression or string methods; in a comment, reword it"],
  [/#"""|"""#|#{2,}/g, "a raw string beyond the simple form", 'use "…" with escapes, or #"…"# with no quote at either end'],
  [/[^\P{C}\n]|[\u2028\u2029]/gu, "an invisible or control character", "remove it (lines end with a line feed, and indents are spaces)"],
];

/** A mark or a sign that is no letter, digit or look-alike of ASCII: "●" or "–", never "é" or "Ⓢ". */
const plainSign = (ch: string): boolean => /^[\p{S}\p{P}]$/u.test(ch) && ch.normalize("NFKC") === ch;

/** Reads [text]: every refusal in order, and its code with comments and strings' words blanked, position by position. */
export function strictRead(text: string): { refusals: Refusal[]; code: string } {
  const refusals: Refusal[] = [];
  const out = [...text].flatMap((ch) => (ch === "\n" ? [ch] : Array<string>(ch.length).fill(" ")));
  const refuse = (at: number, what: string, fix: string, listable = true): void => void refusals.push({ at, what, fix, listable });
  /** Ends the reading: what comes after [at] cannot be told apart any more. */
  class Stop extends Error {}
  const stop = (at: number, what: string, fix: string): never => {
    refuse(at, what, fix, false);
    throw new Stop();
  };
  let i = 0;
  const keep = (n: number): void => {
    for (const end = i + n; i < end; i++) out[i] = text[i]!;
  };
  const wordAt = (at: number): string => /^\w*/.exec(text.slice(at, at + 64))![0];

  /** Code to the end, or to the bracket that closes an interpolation. */
  function code(interpolation: boolean): void {
    let depth = 0;
    while (i < text.length) {
      const ch = text[i]!;
      if (interpolation && (ch === "\n" || text.startsWith("//", i) || text.startsWith('"""', i))) {
        stop(i, "a string interpolation with a comment, a line break or a multi-line string in it", "name the value in a let before the string");
      }
      if (text.startsWith("//", i)) {
        while (i < text.length && text[i] !== "\n") i++;
        continue;
      }
      if (ch === "/" && !(text[i - 1] === " " && text[i + 1] === " ")) {
        stop(i, "a slash that may open a regex literal", "put a space on both sides to divide; use NSRegularExpression or string methods to match");
      }
      if (ch === '"' || text.startsWith('#"', i)) {
        string();
        continue;
      }
      if (ch === "'") stop(i, "a single quote in code", 'use "…"');
      if (ch === "`") refuse(i, "a name in backticks", "choose a name that needs none");
      if (ch.charCodeAt(0) > 0x7f) refuse(i, "a character beyond ASCII in code", "write names and operators in ASCII letters");
      if (ch === "#" && !HASH_WORDS.has(wordAt(i + 1))) {
        refuse(i, `#${wordAt(i + 1)}: a macro or a conditional block`, "write the code out, and switch on BuildFlavor.isDebug; add a # word that is neither to HASH_WORDS (swift-strict.ts)");
      }
      if (ch === "@" && !ATTRIBUTES.has(wordAt(i + 1))) {
        refuse(i, `@${wordAt(i + 1)}: an attribute off the list, which may be a macro`, "write the code out, or add an attribute of the language itself to ATTRIBUTES (swift-strict.ts)");
      }
      if (ch === "." && /[ \n]/.test(text[i + 1] ?? "") && text[i - 1] !== ".") {
        refuse(i, "a dot apart from its name", "start the next line with the dot, and put no space after it");
      }
      if (/[A-Za-z_]/.test(ch) && !/\w/.test(text[i - 1] ?? "")) {
        const word = wordAt(i);
        if (word === "operator" || word === "precedencegroup") refuse(i, "an operator of our own", "write a function with a name");
      }
      if (interpolation && ch === "(") depth++;
      if (interpolation && ch === ")" && depth-- === 0) return keep(1);
      keep(1);
    }
    if (interpolation) stop(i - 1, "a string interpolation that does not end", "close it");
  }

  function string(): void {
    const from = i;
    const pound = text[i] === "#" ? "#" : "";
    const multi = text.startsWith('"""', i);
    if (pound && text.startsWith('"""', i + 1)) stop(i, RAW[2]![1], RAW[2]![2]);
    if (multi && text[i + 3] !== "\n") stop(i, "a multi-line string that opens in the middle of a line", 'put a line break after """');
    const close = multi ? '"""' : `"${pound}`;
    const escape = `\\${pound}`;
    keep(multi ? 3 : pound.length + 1);
    while (i < text.length) {
      if (text.startsWith(close, i)) {
        if (multi && text.slice(text.lastIndexOf("\n", i) + 1, i).trim() !== "") {
          stop(i, "a multi-line string that closes in the middle of a line", 'put """ on a line of its own');
        }
        return keep(close.length);
      }
      if (!multi && text[i] === "\n") break;
      if (text.startsWith(`${escape}(`, i)) {
        keep(escape.length + 1);
        code(true);
      } else if (text.startsWith(escape, i)) {
        escaped(i, escape.length);
      } else {
        const ch = String.fromCodePoint(text.codePointAt(i)!);
        if (ch.codePointAt(0)! > 0x7f && !plainSign(ch)) {
          refuse(i, "a letter beyond ASCII in a string", "write it in ASCII; for words that need the letter, list the line");
        }
        i += ch.length;
      }
    }
    stop(from, "a string that does not end", "close it on its own line");
  }

  function escaped(at: number, length: number): void {
    const rest = text.slice(at + length, at + length + 12);
    const hex = /^u\{([0-9A-Fa-f]{1,8})\}/.exec(rest);
    if (hex) {
      const value = parseInt(hex[1]!, 16);
      if (value <= 0x7f) refuse(at, "an escape that spells an ASCII character", "write the character itself");
      else if (value > 0x10ffff || !plainSign(String.fromCodePoint(value))) {
        refuse(at, "an escape for a letter or an invisible character", "write it in ASCII; for words that need it, list the line");
      }
      i = at + length + hex[0].length;
    } else if (/^[\\"'nrt0]/.test(rest)) i = at + length + 1;
    else stop(at, "a backslash the reader does not know, or one that joins two lines", "write the text on one line, with the plain escapes");
  }

  for (const [re, what, fix] of RAW) for (const m of text.matchAll(re)) refuse(m.index, what, fix);
  try {
    code(false);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
  }
  return { refusals: refusals.sort((a, b) => a.at - b.at), code: out.join("") };
}
