// The checker behind phone-storage.test.ts: what a page of the phone app uses of the browser's `navigator` and
// `window`, read from the syntax tree of a module as esbuild writes it. An allowlist:
//
// - `navigator` and `window` stand only before a dot and a name on their list. Kept in a variable, handed on, taken
//   apart or read by a computed name, they are refused, except in the exact lines of HANDED_ON.
// - The other names of the same objects (`self`, `globalThis`, `clientInformation`, a document's `defaultView` ...) are
//   refused, and so are `window.name` and the bare `name`. A variable the module declares under such a name is its own:
//   esbuild gives it another name wherever the module uses the window's too.
// - A page hands the window on as `win` (HANDED_ON): that too stands only before a dot, and not before one of these names.
//
// It is for ordinary code and for mistakes. It does not follow a value through functions, objects or other names.
import ts from "typescript";

export const NAVIGATOR: ReadonlySet<string> = new Set(["maxTouchPoints", "userAgent", "wakeLock"]);
export const WINDOW: ReadonlySet<string> = new Set([
  "addEventListener", "classbeatRoom", "innerHeight", "innerWidth", "location", "room", "screen",
]);
/** Where one of the two is handed on or kept, by file: the whole of its use there, as esbuild writes it. */
export const HANDED_ON: Readonly<Record<string, readonly string[]>> = {
  "player/app/src/renderer/room.ts": ["announceFrame(window, frame)"],
  "player/mobile/src/room/phone-layouts.ts": ["phoneRoomOptions(opts, win)"],
  "player/mobile/src/room/phone-follower.ts": ["mountFollowSheet(win, {"],
  "player/mobile/src/main.ts": ["usePhoneLayouts(window)", "phoneFollower(roomFollow(), window, { now, every })"],
  "web/src/companion/wake.ts": [
    'api() {\n    const n = navigator;\n    return n.wakeLock && typeof n.wakeLock.request == "function" ? n.wakeLock : null;\n  }',
  ],
  "web/src/rider/sensor-panel.ts": ["browserWords(isIphone(navigator))"],
};
/** Names of the window that a module may also give to a variable of its own. */
const OTHER_NAMES: ReadonlySet<string> = new Set(["frames", "name", "opener", "parent", "self", "top"]);
/** Names that are refused wherever they stand, a member's too. */
const NEVER: ReadonlySet<string> = new Set(["clientInformation", "contentWindow", "defaultView", "globalThis"]);

/** What a failure says: each use, and what to do about it. */
export const told = (uses: readonly string[]): string => `${uses.join("\n")}

Of the phone app's pages only rider mode (player/mobile/src/rider/) may keep anything in the web view. To do:
- A name of navigator or window that is not on its list: add it to NAVIGATOR or WINDOW in player/app/test/unit/page-globals-check.ts,
  if it stores nothing and does not give the whole object. A listed name that no page uses any more: take it out.
- A line that keeps or hands on navigator or window, new or edited: use a listed name instead, or write the line in HANDED_ON
  there as esbuild writes it (without comments and types, strings in double quotes), if you have read that what gets it stores nothing.
- Do not add storage, window.name or another name of the window: keep the value in memory, in native code or in rider mode's folder.
`;

/** The name is a member's or a key's, not a variable read. */
function isMember(node: ts.Identifier): boolean {
  const p = node.parent;
  if (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isAccessor(p)) return p.name === node;
  return (ts.isBindingElement(p) || ts.isImportSpecifier(p)) ? p.propertyName === node : ts.isExportSpecifier(p) && (p.parent.parent.moduleSpecifier !== undefined || (p.propertyName !== undefined && p.name === node));
}

/** The name is given to something here: a variable, a parameter, a function, a class or an import. */
function isDeclared(node: ts.Identifier): boolean {
  const p = node.parent;
  return (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) ||
    ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) && p.name === node;
}

/** Each use that is not allowed, with the text around it. `code` is what esbuild writes for the file at `path`. */
export function pageGlobals(path: string, code: string): string[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const found: string[] = [];
  const handedOn = (HANDED_ON[path] ?? []).map((text) => {
    const at = code.indexOf(text);
    if (at === -1 || code.includes(text, at + 1)) found.push(`a line of HANDED_ON is not there once: ${text}`);
    return [at, at + text.length] as const;
  });
  const isHandedOn = (at: number): boolean => handedOn.some(([from, to]) => from <= at && at < to);
  const names: ts.Identifier[] = [];
  const walk = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.push(node);
    ts.forEachChild(node, walk);
  };
  walk(source);
  const own = new Set(names.filter(isDeclared).map((n) => n.text));
  for (const node of names) {
    const { text, parent: p } = node;
    const list = text === "navigator" ? NAVIGATOR : text === "window" ? WINDOW : null;
    const start = node.getStart();
    // `typeof` gives a word and keeps nothing.
    if (ts.isTypeOfExpression(p)) continue;
    let bad = NEVER.has(text);
    if (list !== null) {
      const allowed = ts.isPropertyAccessExpression(p) && p.expression === node && list.has(p.name.text);
      bad = !allowed && !isHandedOn(start);
    } else if (OTHER_NAMES.has(text)) bad = isMember(node) ? text === "self" && (ts.isPropertyAccessExpression(p) || ts.isBindingElement(p)) : !own.has(text);
    else if (text === "win" && !isMember(node) && !isDeclared(node)) bad = !(ts.isPropertyAccessExpression(p) && !OTHER_NAMES.has(p.name.text)) && !isHandedOn(start);
    if (bad) found.push(p.getText().slice(0, 120));
  }
  return found;
}
