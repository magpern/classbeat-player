// The reader of rules 9, 10 and 12 for TypeScript and JavaScript (rule-scan.ts), from the syntax tree, so a
// comment may name a rule. An API is banned as a name or as a string key; a load name in any string or template,
// and in a key of an object literal or an enum member, also where literals and constants of the file are joined.
import ts from "typescript";
import { apiRule, CAPTURE_ATTRIBUTE } from "./rule-names.ts";
import { allowsCapture, CAPTURE_FINDING, FRAME_FINDING, isNetworkAddress, loadFindings, NETWORK_FINDING, tagFindings } from "./rule-scan-markup.ts";

type Constants = ReadonlyMap<string, string>;

/**
 * The text of literals, constants and their joins with `+` or in a template; null when it is not written out.
 * A part of a template that is not written out is kept apart from its neighbours.
 */
function joined(n: ts.Expression, constants: Constants): string | null {
  if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
  if (ts.isIdentifier(n)) return constants.get(n.text) ?? null;
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return joined(n.expression, constants);
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => (joined(s.expression, constants) ?? "\0") + s.literal.text).join("");
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
  const [left, right] = [joined(n.left, constants), joined(n.right, constants)];
  return left === null || right === null ? null : left + right;
}

/** Each `const` of the file with a written-out text. A name declared twice with two texts is left out. */
function constantsOf(sf: ts.SourceFile): Constants {
  const found = new Map<string, string>();
  const twice = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && n.parent.flags & ts.NodeFlags.Const) {
      const value = joined(n.initializer, found);
      if (value !== null) {
        if (found.has(n.name.text) && found.get(n.name.text) !== value) twice.add(n.name.text);
        found.set(n.name.text, value);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const name of twice) found.delete(name);
  return found;
}

const keyOf = (name: ts.PropertyName): string => (ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : "");

/** The attribute or property a node gives a value to, and that value (null when it is not written out). */
function assigned(n: ts.Node, constants: Constants): readonly [string, string | null, "attribute" | "property"] | null {
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(set|toggle)Attribute$/.test(n.expression.name.text)) {
    const [name, value] = n.arguments;
    const key = name && joined(name, constants);
    return key ? [key.toLowerCase(), value ? joined(value, constants) : "", "attribute"] : null;
  }
  if (ts.isPropertyAssignment(n)) return [keyOf(n.name), joined(n.initializer, constants), "property"];
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
  const left = n.left;
  const key = ts.isPropertyAccessExpression(left) ? left.name.text : ts.isElementAccessExpression(left) ? joined(left.argumentExpression, constants) : null;
  return key ? [key, joined(n.right, constants), "property"] : null;
}

/** Is this object literal the attributes of a file input? */
const isFileInput = (n: ts.Node, constants: Constants): boolean =>
  ts.isObjectLiteralExpression(n) && n.properties.some((p) => ts.isPropertyAssignment(p) && keyOf(p.name) === "type" && joined(p.initializer, constants) === "file");

/** What a node turns on: a file input's capture, or a frame's camera, microphone or screen. */
function turnsOn(n: ts.Node, constants: Constants): string[] {
  const given = assigned(n, constants);
  if (!given) return [];
  const [name, value, how] = given;
  if (name === "allow") return value !== null && allowsCapture(value) ? [FRAME_FINDING] : [];
  if (name !== CAPTURE_ATTRIBUTE) return [];
  // As a property it is also an event listener's option or a page's own state: there the two values of the
  // attribute count, or a file input beside it.
  const capture = how === "attribute" || value === "user" || value === "environment" || (ts.isPropertyAssignment(n) && isFileInput(n.parent, constants));
  return capture ? [CAPTURE_FINDING] : [];
}

/** The address a node loads a module or a script from, when it is written out. */
function loadedFrom(n: ts.Node, constants: Constants): string | null {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) return joined(n.moduleSpecifier, constants);
  if (!ts.isCallExpression(n) && !ts.isNewExpression(n)) return null;
  const callee = n.expression.kind === ts.SyntaxKind.ImportKeyword ? "import" : ts.isIdentifier(n.expression) ? n.expression.text : "";
  const first = n.arguments?.[0];
  return first && /^(import|require|importScripts|Worker|SharedWorker)$/.test(callee) ? joined(first, constants) : null;
}

export function scanCode(fileName: string, source: string): string[] {
  const kind = /\.[cm]?js$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const constants = constantsOf(sf);
  const out: string[] = [];
  const report = (n: ts.Node, found: readonly string[]): void => {
    for (const what of found) out.push(`${what}, line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
  };
  const api = (name: string): string[] => (apiRule(name) ? [`${name} (${apiRule(name)})`] : []);
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) {
      report(n, api(n.text));
      const p = n.parent;
      if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isEnumMember(p)) && p.name === n) report(n, loadFindings(n.text));
    } else if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      report(n, [...api(n.text), ...loadFindings(n.text), ...tagFindings(n.text)]);
    } else if (ts.isBinaryExpression(n) || ts.isTemplateExpression(n)) report(n, loadFindings(joined(n, constants) ?? ""));
    report(n, turnsOn(n, constants));
    const address = loadedFrom(n, constants);
    if (address !== null && isNetworkAddress(address)) report(n, [NETWORK_FINDING]);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
