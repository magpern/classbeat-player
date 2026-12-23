// The checker behind phone-storage.test.ts: what a page of the phone app uses of the browser's `navigator` and
// `window`, read from the syntax tree of a module as esbuild writes it. An allowlist:
//
// - `navigator` and `window` stand only before a dot and a name on their list. Kept in a variable, handed on, taken
//   apart or read by a computed name, they are refused, except in the exact lines of HANDED_ON.
// - The other names of the same object (`self`, `globalThis`, a document's `defaultView` ...) are refused, and so are
//   `window.name` and the bare `name`. A variable the module declares
//   under such a name is its own, where it holds.
import ts from "typescript";

export const NAVIGATOR: ReadonlySet<string> = new Set(["maxTouchPoints", "userAgent", "wakeLock"]);
export const WINDOW: ReadonlySet<string> = new Set([
  "addEventListener", "classbeatRoom", "innerHeight", "innerWidth", "location", "room", "screen",
]);
/** Where one of the two is handed on or kept, by file: the whole of its use there, as esbuild writes it. */
export const HANDED_ON: Readonly<Record<string, readonly string[]>> = {
  "player/app/src/renderer/room.ts": ["announceFrame(window, frame)"],
  "player/mobile/src/main.ts": ["usePhoneLayouts(window)", "phoneFollower(roomFollow(), window, { now, every })"],
  "web/src/companion/wake.ts": [
    'api() {\n    const n = navigator;\n    return n.wakeLock && typeof n.wakeLock.request == "function" ? n.wakeLock : null;\n  }',
  ],
  "web/src/rider/sensor-panel.ts": ["browserWords(isIphone(navigator))"],
};
/** Names of the window that a module may also give to a variable of its own. */
const OTHER_NAMES: ReadonlySet<string> = new Set(["frames", "name", "opener", "parent", "self", "top"]);
/** Names that are refused wherever they stand, a member's too. */
const NEVER: ReadonlySet<string> = new Set(["contentWindow", "defaultView", "globalThis"]);

/** The name is a member's or a key's, not a variable read. */
function isMember(node: ts.Identifier): boolean {
  const p = node.parent;
  if (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isAccessor(p)) return p.name === node;
  return (ts.isBindingElement(p) || ts.isImportSpecifier(p)) ? p.propertyName === node : ts.isExportSpecifier(p) && (p.propertyName !== undefined && p.name === node);
}

/** The name is given to something here: a variable, a parameter, a function, a class or an import. */
function isDeclared(node: ts.Identifier): boolean {
  const p = node.parent;
  return (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) ||
    ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) && p.name === node;
}

/** Where a declared name holds: its function for a parameter, else the block, the loop or the file it stands in. */
function scopeOf(name: ts.Identifier): ts.Node {
  let at: ts.Node = name.parent;
  while (ts.isBindingElement(at) || ts.isObjectBindingPattern(at) || ts.isArrayBindingPattern(at)) at = at.parent;
  if (ts.isParameter(at) || ts.isFunctionDeclaration(at) || ts.isClassDeclaration(at)) at = at.parent;
  while (!(ts.isSourceFile(at) || ts.isBlock(at) || ts.isCaseBlock(at) || ts.isIterationStatement(at, false) || ts.isCatchClause(at) || ts.isFunctionLike(at) || ts.isClassExpression(at))) at = at.parent;
  return at;
}

/** Each use that is not allowed, with the text around it. `code` is what esbuild writes for the file at `path`. */
export function pageGlobals(path: string, code: string): string[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const found: string[] = [];
  const handedOn = (HANDED_ON[path] ?? []).map((text) => {
    const at = code.indexOf(text);
    if (at === -1 || code.includes(text, at + 1)) found.push(`not there once: ${text}`);
    return [at, at + text.length] as const;
  });
  const names: ts.Identifier[] = [];
  const walk = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.push(node);
    ts.forEachChild(node, walk);
  };
  walk(source);
  const own = new Map<ts.Node, Set<string>>();
  for (const n of names.filter(isDeclared)) {
    const scope = scopeOf(n);
    own.set(scope, (own.get(scope) ?? new Set()).add(n.text));
  }
  const isOwn = (node: ts.Identifier): boolean => {
    for (let at: ts.Node | undefined = node; at !== undefined; at = at.parent) if (own.get(at)?.has(node.text)) return true;
    return false;
  };
  for (const node of names) {
    const { text, parent: p } = node;
    const list = text === "navigator" ? NAVIGATOR : text === "window" ? WINDOW : null;
    const start = node.getStart();
    let bad = NEVER.has(text);
    if (list !== null) {
      const allowed = ts.isPropertyAccessExpression(p) && p.expression === node && list.has(p.name.text);
      bad = !allowed && !handedOn.some(([from, to]) => from <= start && start < to);
    } else if (OTHER_NAMES.has(text)) bad = !isMember(node) && !isOwn(node);
    // What a page hands on as `win` (HANDED_ON) is the window too.
    if (text === "win" && ts.isPropertyAccessExpression(p) && p.expression === node && p.name.text === "name") bad = true;
    if (bad) found.push(p.getText().slice(0, 120));
  }
  return found;
}
