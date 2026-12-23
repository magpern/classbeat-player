// The paths a source file names, read from its text alone (pure: no file is opened here). Used by
// scripts/shared-imports.mjs, whose header says what counts as a use.
const TOP = "backend|schema|web|player|docs|docker|scripts";

const REL = /(?<![\w.\/-])((?:\.\.\/)+[\w@.\-\/]*)/g;
const DOTS = /["']\.\.["'](?:\s*[,\/]\s*["'][\w@.\-]+["'])*/g;
const ROOT = new RegExp(`(?<![\\w.\\/-])((?:${TOP})\\/[\\w@.\\-][\\w@.\\-\\/]*)`, "g");
const ANCHORED = new RegExp(`(?:\\b(?:REPO|ROOT|REPO_ROOT|repo|repoRoot)\\s*,|\\.parents\\[\\d+\\]\\s*/)\\s*["'](${TOP})["'](?=\\s*(?:[);]|$|,(?!\\s*["'])))`, "gm");
const SEGS = new RegExp(`["'](?:${TOP})["'](?:\\s*[,\\/]\\s*["'][\\w@.\\-]+["'])+`, "g");

const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\s*\(\s*|\bnew\s+URL\s*\(\s*)(["'`])(\.{1,2}(?:\/[^"'`$\n]*)?)/g;
const URL_META = /\bnew\s+URL\s*\(\s*(["'`])([^"'`$\n:]+)\1\s*,\s*import\.meta\.url/g;
const CSS_REF = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)|\burl\(\s*["']?([^"')]+?)["']?\s*\)/g;
const HTML_REF = /\b(?:src|href)\s*=\s*["']([^"']+)["']/g;

// Is the match text[at..end) inside a '...' or "..." string that opened on its own line? A lint test's source given
// as a string ('import { x } from "../x.ts";') is data, not an import. Only a sure answer is yes: a string starts
// where code can have one, ends on its line and holds the whole match. A quote that stands alone before the match
// (in a regular expression, a comment or a word like don't) opens nothing, so it cannot hide a real import (#1194).
const REGEX_BEFORE = /(^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|await|yield|void|delete))\s*$/;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y;
const QUOTED = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\\n])*`|\/\*.*?\*\//y;
export function quoted(text, at, end = at + 1) {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  for (let i = start; i < at; i++) {
    const c = text[i];
    if (!"'\"`/".includes(c)) continue;
    if (c === "/" && text[i + 1] === "/") return false;
    const word = c === "'" && /[\w$]/.test(text[i - 1] ?? "");
    const span = c === "/" && REGEX_BEFORE.test(text.slice(start, i)) && text[i + 1] !== "*" ? REGEX : QUOTED;
    span.lastIndex = i;
    const m = word ? null : span.exec(text);
    if (!m) continue;
    const close = i + m[0].length;
    if (close <= at) i = close - 1;
    else if ((c === "'" || c === '"') && close >= end) return true;
  }
  return false;
}

// The paths a file loads: what a bundler would follow, resolved from the file's own folder. Read from the source
// as it is, comments and all, so that nothing a comment stripper gets wrong can hide one.
export function imports(file, text) {
  const found = [];
  if (CODE.test(file)) {
    for (const m of [...text.matchAll(IMPORT), ...text.matchAll(URL_META)]) if (!quoted(text, m.index, m.index + m[0].length)) found.push(m[2]);
  } else if (/\.(css|html)$/.test(file)) {
    for (const m of text.matchAll(CSS_REF)) found.push(m[1] ?? m[2]);
    if (file.endsWith(".html")) for (const m of text.matchAll(HTML_REF)) found.push(m[1]);
  }
  // An address of its own (https:, data:, "/x", "#x") is not a file of the repository.
  return [...new Set(found.map((s) => s.replace(/[?#].*$/, "")).filter((s) => s !== "" && !/^([a-z][\w+.-]*:|\/|\$|\{)/i.test(s)))];
}

// Source without comments (strings are kept whole, so a "/*" inside one starts nothing): a "//" starts one only at
// the start of a line or after a space, so "https://" stays.
export function code(file, text) {
  if (/\.json$/.test(file) && !/(^|\/)tsconfig[^/]*\.json$/.test(file)) return text;
  if (/\.(py|sh|toml|ya?ml|rb|properties)$|(^|\/)(Podfile|Dockerfile[^/]*)$/.test(file)) return text.replace(/(^|\s)#.*$/gm, "$1");
  if (/\.html$/.test(file)) return text.replace(/<!--[\s\S]*?-->/g, "");
  return text.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm,
    (_, string, space) => string ?? space ?? "",
  );
}

export function tokens(text) {
  const out = [];
  const trim = (s) => s.replace(/[.,:\/]+$/, "");
  const joined = (s) => [...s.matchAll(/["']([^"']+)["']/g)].map((x) => x[1]).join("/");
  for (const m of text.matchAll(REL)) out.push({ rel: true, p: trim(m[1]) });
  for (const m of text.matchAll(DOTS)) out.push({ rel: true, p: joined(m[0]) });
  for (const m of text.matchAll(ROOT)) out.push({ rel: false, p: trim(m[1]) });
  for (const m of text.matchAll(ANCHORED)) out.push({ rel: false, p: m[1] });
  for (const m of text.matchAll(SEGS)) out.push({ rel: false, p: joined(m[0]) });
  return out.filter((t) => !/^(\.\.\/?)+$/.test(t.p));
}
