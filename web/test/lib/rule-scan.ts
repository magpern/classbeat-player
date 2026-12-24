// Reads one file for what rules 9, 10 and 12 forbid (rule-names.ts). Code is read from its syntax tree, so a
// comment may name a rule; in code, an API is banned as a name or as a string key, and a load name in any text
// a page could show: a string, a template or a property name. HTML, CSS and JSON are read without their comments.
import ts from "typescript";
import { apiRule, CAPTURE_ATTRIBUTE, loadNamesIn } from "./rule-names.ts";

const loadFindings = (text: string): string[] => loadNamesIn(text).map((name) => `"${name}" (rule 9, a load name)`);

/** Markup for a file input that opens the camera or the microphone. */
const CAPTURE_MARKUP = /<\s*input\b[^<>]*\s["']?capture(?![\w-])/i;
const captureMarkup = (text: string): string[] => (CAPTURE_MARKUP.test(text) ? ["a file input with capture (rule 12, capture)"] : []);

/** The text of a string literal or of literals joined with `+`; null when a part is not written out. */
function joined(n: ts.Expression): string | null {
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isParenthesizedExpression(n)) return joined(n.expression);
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
  const [left, right] = [joined(n.left), joined(n.right)];
  return left === null || right === null ? null : left + right;
}

/** Does this node turn on a file input's capture: an attribute set by name, or a text value given to `capture`? */
function setsCapture(n: ts.Node): boolean {
  if (ts.isCallExpression(n)) {
    const callee = n.expression;
    const first = n.arguments[0];
    return ts.isPropertyAccessExpression(callee) && callee.name.text === "setAttribute" && !!first && ts.isStringLiteralLike(first) && first.text.toLowerCase() === CAPTURE_ATTRIBUTE;
  }
  // `{ capture: true }` of an event listener is not this: the attribute takes a text.
  if (ts.isPropertyAssignment(n)) return (ts.isIdentifier(n.name) || ts.isStringLiteralLike(n.name)) && n.name.text === CAPTURE_ATTRIBUTE && joined(n.initializer) !== null;
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
  return ts.isPropertyAccessExpression(n.left) && n.left.name.text === CAPTURE_ATTRIBUTE && joined(n.right) !== null;
}

function scanCode(fileName: string, source: string): string[] {
  const kind = /\.[cm]?js$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const out: string[] = [];
  const report = (n: ts.Node, found: readonly string[]): void => {
    for (const what of found) out.push(`${what}, line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
  };
  const api = (name: string): string[] => (apiRule(name) ? [`${name} (${apiRule(name)})`] : []);
  const text = (value: string): string[] => [...api(value), ...loadFindings(value), ...captureMarkup(value)];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) {
      report(n, api(n.text));
      const p = n.parent;
      if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isEnumMember(p)) && p.name === n) report(n, loadFindings(n.text));
    } else if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) report(n, text(n.text));
    else if (ts.isBinaryExpression(n)) {
      // A name split over `+`, for the length of a line: only what no single part already shows.
      const whole = joined(n);
      if (whole !== null && !(ts.isBinaryExpression(n.parent) && joined(n.parent) !== null)) {
        const parts = [n.left, n.right].flatMap((side) => loadNamesIn(joined(side) ?? ""));
        report(n, loadFindings(whole).filter((f) => !parts.some((name) => f.startsWith(`"${name}"`))));
      }
    }
    if (setsCapture(n)) report(n, ["a file input with capture (rule 12, capture)"]);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const SPACES = /&(nbsp|#160|#xa0|#32|#x20);/gi;

/** Markup: its attributes and its text, also with the tags between two words taken away. */
function scanMarkup(source: string): string[] {
  const html = source.replace(/<!--[\s\S]*?-->/g, " ").replace(SPACES, " ").replace(/&(shy|#173|#xad);/gi, "");
  const shown = html.replace(/<[^<>]*>/g, " ");
  const apis = [...html.matchAll(/[A-Za-z]+/g)].map((m) => m[0]).filter((word) => apiRule(word)).map((word) => `${word} (${apiRule(word)})`);
  return [...new Set([...apis, ...loadFindings(html), ...loadFindings(shown), ...captureMarkup(html)])];
}

function scanJson(source: string): string[] {
  const texts: string[] = [];
  JSON.parse(source, (key, value: unknown) => {
    texts.push(key, typeof value === "string" ? value : "");
    return value;
  });
  return [...new Set(texts.flatMap(loadFindings))];
}

/** Files with no text to read. A kind that is neither here nor read below fails the guard until it is added. */
export const BINARY = /\.(woff2?|ttf|otf|png|jpe?g|webp|gif|ico)$/i;

/** What one file holds that rules 9, 10 and 12 forbid; empty when it holds nothing. */
export function ruleFindings(fileName: string, source: string): string[] {
  if (/\.([cm]?ts|[cm]?js)$/.test(fileName)) return scanCode(fileName, source);
  if (/\.(html|svg)$/.test(fileName)) return scanMarkup(source);
  // CSS escapes a line break in a string as backslash-newline; comments show nothing.
  if (fileName.endsWith(".css")) return loadFindings(source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\\r?\n/g, ""));
  if (fileName.endsWith(".json")) return scanJson(source);
  if (/\.(txt|md|webmanifest|sh)$|(^|\/)\.gitignore$/.test(fileName)) return loadFindings(source);
  return [`a kind of file the rule guard does not read (web/test/lib/rule-scan.ts)`];
}
