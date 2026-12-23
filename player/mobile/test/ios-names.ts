// The names in the iOS app's Swift and its tests (issue #1152, ADR 0016 section 8). The other guards find
// things by their names, so a system name is on a list, and a name of ours is on another and is trusted
// where it means ours. This is for ordinary code and for mistakes: it reads the usual forms of Swift, and it
// does not claim to stop someone who works around it on purpose.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { OWN } from "./ios-own-names.ts";
import { isSwift, swiftFiles } from "./ios-sources.ts";
import { APP_MEMBERS, APP_NAMES, APP_WORDS, TEST_NAMES } from "./ios-system-names.ts";
import { typesOf } from "./ios-transport-rules.ts";
import { bindings, capitals, patterns, type Use } from "./swift-names.ts";
import { scopes, type Declared, type Scopes } from "./swift-scopes.ts";
import { strictRead } from "./swift-strict.ts";
import { freeWords, membersOff, ownWords, sharedWords } from "./swift-words.ts";

type Kind = "unlisted" | "undeclared" | "stands in" | "extension" | "operator" | "word";
export interface Fault {
  readonly kind: Kind;
  readonly at: number;
  readonly name: string;
  readonly what: string;
  readonly fix: string;
}

const local = (path: string): string => path.split(sep).join("/").replace(/^ios\/App\//, "");
const isApp = (path: string): boolean => local(path).startsWith("App/");
const own = (path: string): string => /([^/]*)\.swift$/.exec(local(path))?.[1] ?? "";
const listed = (path: string): string[] => (OWN[local(path)] ?? "").split(" ").filter((n) => n !== "");
const pathOf = (d: Declared): string => (d.outer ? `${d.outer}.${d.name}` : d.name);

const READ = swiftFiles.map((f) => ({ path: local(f.path), app: isApp(f.path), code: strictRead(f.text).code })).map((f) => ({ ...f, scopes: scopes(f.code) }));
const SHARED_WORDS = sharedWords(READ.filter((f) => f.app).map((f) => f.code));

/** What each name of ours means in one file, where it means that. */
class Meaning {
  private readonly here: readonly Declared[];
  private readonly all: readonly Declared[];
  private readonly mine: Scopes;
  constructor(path: string, mine: Scopes) {
    const known = (p: string, ds: readonly Declared[]): Declared[] => ds.filter((d) => listed(p).includes(d.name) || (d.name === own(p) && d.outer === ""));
    this.mine = mine;
    this.here = known(path, mine.declared);
    const others = READ.filter((f) => f.path !== local(path) && (f.app || !isApp(path)));
    this.all = [...this.here, ...others.flatMap((f) => known(f.path, f.scopes.declared).filter((d) => !d.hidden && !d.within))];
  }
  /** The declaration that a name written plainly at [at] means; none when it is the system's there. */
  plain(name: string, at: number): Declared | undefined {
    return this.all.find((d) => {
      if (d.name !== name) return false;
      if (this.here.includes(d) && at === d.at) return true;
      if (d.within) return at >= d.within[0] && at <= d.within[1];
      return d.outer === "" || this.mine.bodies.some((b) => b.type === d.outer && at > b.from && at < b.to);
    });
  }
  /** The full name that `A.B.C` at [at] means, through our aliases. */
  dotted(chain: string, at: number): string | undefined {
    const [first, ...rest] = chain.split(".");
    const start = this.plain(first!, at);
    let path = start && this.through(start);
    for (const part of rest) {
      const next = this.all.find((d) => path !== undefined && pathOf(d) === `${path}.${part}`);
      path = next && this.through(next);
    }
    return path;
  }
  private through(d: Declared): string | undefined {
    if (d.alias === undefined) return pathOf(d);
    return d.alias.split(".")[0] === d.name ? undefined : this.dotted(d.alias, d.at);
  }
  elsewhere(name: string): Declared | undefined {
    return this.all.find((d) => d.name === name);
  }
}

/** The first letters of many system names. The lists are the real check; this only stops an own name from looking like one. */
const SYSTEM = /^(NS|UI|WK|CF|CG|CA|CI|CT|AV|URL|SF|MP|MC|NW|CB|XC|CAP|Capacitor|HTTP|JSON|Sec|LA|Dispatch|OS)([A-Z]|$)/;
/** Functions of the language that the guards read as such: ours may not have their names. These are the usual
 * forms of giving one a name, with the patterns of swift-names.ts, and not a closed list. */
const LANGUAGE = [
  /(?<![\w$.])(?:func\s+|(?:var|let)\s+(?:[\w.?\s]*\([^)]*)?|for\s(?=[^{}]*?\bin\b)(?:(?!\bin\b)[^{}])*?)\b(min|max|abs|zip|stride|swap)\b/g,
  /[,([{]\s*(?:_\s+|\w+\s+)?\b(min|max|abs|zip|stride|swap)\b\s*(?=[,)\]]\s*[^\n]*\bin\b|\bin\b|=(?!=)|:(?!\s*(?:Int\s*[,)=?]|[a-z\d]\w*(?:\.\w+)*\s*[,)])))/g,
  /(?<![\w$.])func\s+(precondition(?:Failure)?|assert(?:ionFailure)?|fatalError)\b/g,
  /(?<![\w$.])(precondition(?:Failure)?|assert(?:ionFailure)?|fatalError)\b(?!\()/g,
];

const ANOTHER_MEANING = "a function of the language given another meaning, or kept";
const RENAME = "call it as it is, name( on one line, or rename the value, such as lowest or longest; this cannot be listed";
/** Names that are the network's: they get a message of their own. */
const NETWORK = /^(?:NS)?URL(?:Session|Connection|Protocol|Download|Credential|Authentication)|^NW[A-Z]|^CF(?:Socket|Host|HTTP|Network|URL|Read|Write|Stream)|^(?:NS)?(?:NetService|InputStream|OutputStream|Stream)|^MC[A-Z]|^SCNetwork|^WKDownload/;
const EXCEPTION = "send the call through BackendTransport.swift, or a rider's link through RiderSocket.swift, the two files of the approved exception (ADR 0016, section 8); a type of the network is not added to a list for any other file";

const READ_ALREADY = new Map<string, readonly Fault[]>();
/** The faults found in a file's names. */
export function nameFaults(path: string, text: string): readonly Fault[] {
  const key = `${path}\n${text}`;
  const known = READ_ALREADY.get(key) ?? findFaults(path, text);
  READ_ALREADY.set(key, known);
  return known;
}
function findFaults(path: string, text: string): Fault[] {
  const { code } = strictRead(text);
  const mine = scopes(code);
  const meaning = new Meaning(path, mine);
  const faults: Fault[] = [];
  const add = (kind: Kind, at: number, name: string, what: string, fix: string): void => void faults.push({ kind, at, name, what, fix });
  const system = (n: string): boolean => APP_NAMES.has(n) || TEST_NAMES.has(n) || SYSTEM.test(n);

  // What the file declares, against its list.
  const list = listed(path);
  const file = `the line of ${local(path)} in OWN (test/ios-own-names.ts)`;
  let itself = false;
  for (const d of mine.declared) {
    if (system(d.name)) add("undeclared", d.at, d.name, "a type of ours with a system name", "give it another name; this cannot be listed");
    else if (!itself && d.name === own(path) && d.outer === "") itself = true;
    else if (list.includes(d.name)) list.splice(list.indexOf(d.name), 1);
    else add("undeclared", d.at, d.name, "a type, alias or type parameter of ours that is not on the list", `add it to ${file}, if its name is no system type's`);
  }
  for (const n of list) add("undeclared", 0, n, "a listed name that the file does not declare", `take it out of ${file}`);
  for (const e of mine.extensions) {
    if (meaning.dotted(e.name, e.at) === undefined) add("extension", e.at, e.name, "an extension of a type that is not ours", "write a function or a type of ours that takes the value; this cannot be listed");
  }
  for (const m of code.matchAll(/(?<![\w$.])func\s+([^\w\s]+)/g)) {
    add("operator", m.index, m[1]!, "an operator function of our own", "let Swift make it (`: Equatable`), or write a function with a name; this cannot be listed");
  }

  // Names that could mean something else than they say.
  const rename = "start the name of a value, a function or a case with a small letter, and write a type only where one is used; this cannot be listed";
  const uses = capitals(code);
  for (const u of bindings(code, uses)) add("stands in", u.at, u.name, "a name with a capital where it may name something of ours that is no type", rename);
  for (const re of LANGUAGE) for (const m of code.matchAll(re)) add("stands in", m.index, m[1]!, ANOTHER_MEANING, RENAME);

  for (const p of patterns(code)) {
    for (const m of code.slice(p.from, p.to).matchAll(/(?<![\w$.])(?:min|max|abs|zip|stride|swap)\b(?!\()/g)) add("stands in", p.from + m.index, m[0], ANOTHER_MEANING, RENAME);
  }

  // Names of the system's, in capitals and in small letters.
  for (const u of uses) {
    if (/^URLSession/.test(u.name) && !typesOf(path).includes(u.name)) add("unlisted", u.at, u.name, "a name of the network's", EXCEPTION);
    else if (!allowed(u, path, code, meaning)) add("unlisted", u.at, u.name, ...unlistedWhy(u, path, meaning));
  }
  if (isApp(path)) {
    const ours = ownWords(code, SHARED_WORDS);
    const how = "use one the app uses already; if it reaches no network, page, file, process or name built at run time, add it to";
    for (const w of freeWords(code, ours)) if (!APP_WORDS.has(w.name)) add("word", w.at, w.name, "a function or value of the system's that is not on the list", `${how} APP_WORDS (test/ios-system-names.ts)`);
    for (const w of membersOff(code, ours)) if (!APP_MEMBERS.has(w.name)) add("word", w.at, w.name, "a member of a system type that is not on the list", `${how} APP_MEMBERS (test/ios-system-names.ts)`);
  }
  return faults.sort((a, b) => a.at - b.at);
}

function allowed(u: Use, path: string, code: string, meaning: Meaning): boolean {
  if (APP_NAMES.has(u.name) || (!isApp(path) && TEST_NAMES.has(u.name)) || (u.prev === "if" && /#if\s+$/.test(code.slice(0, u.at)))) return true;
  if (!u.member) return meaning.plain(u.name, u.at) !== undefined;
  const chain = /([\w.]+)\s*\.\s*$/.exec(code.slice(0, u.at).slice(-300))?.[1];
  return chain !== undefined && meaning.dotted(`${chain}.${u.name}`, u.at) !== undefined;
}
function unlistedWhy(u: Use, path: string, meaning: Meaning): [what: string, fix: string] {
  const d = meaning.elsewhere(u.name);
  if (d && !d.within) return ["a name of ours in a place where it is not ours", d.outer ? `write it with its outer type, ${pathOf(d)}` : "use it as declared"];
  if (NETWORK.test(u.name)) return ["a name of the network's", EXCEPTION];
  const list = isApp(path) ? "APP_NAMES" : "TEST_NAMES";
  return ["a system name that is not on the list", `use a type on the list; if this one reaches no network, page, file or process, add it to ${list} (test/ios-system-names.ts)`];
}

/** The faults as lines to read: where, which name, what is wrong and what to do. */
export const nameLines = (path: string, text: string): string[] =>
  !isSwift(path)
    ? []
    : nameFaults(path, text).map((f) => `${path.split(sep).join("/")}:${text.slice(0, f.at).split("\n").length}: ${f.name}: ${f.what}. To do: ${f.fix}`);

const faulty = (...kinds: Kind[]): Check => (path, text) => isSwift(path) && nameFaults(path, text).some((f) => kinds.includes(f.kind));
/** One check for each kind of fault, by the name the tests give it. */
export const NAME_CHECKS: ReadonlyArray<[name: string, check: Check]> = [
  ["a name off the list", faulty("unlisted")],
  ["a declaration off the list", faulty("undeclared")],
  ["a name in another's place", faulty("stands in")],
  ["an extension of a system type", faulty("extension")],
  ["an operator function", faulty("operator")],
  ["a system function or member off the list", faulty("word")],
];
