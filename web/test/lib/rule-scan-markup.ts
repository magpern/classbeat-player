// The readers of rules 9, 10 and 12 for HTML, CSS and JSON (rule-scan.ts). Each reads what the browser shows
// or acts on: comments are left out, and HTML entities and CSS escapes are decoded first.
import { apiRule, loadNamesIn } from "./rule-names.ts";

export const loadFindings = (text: string): string[] => loadNamesIn(text).map((name) => `"${name}" (rule 9, a load name)`);

export const CAPTURE_FINDING = "a file input with capture (rule 12, capture)";
export const FRAME_FINDING = "a frame allowed to capture (rule 12, capture)";
export const NETWORK_FINDING = "code or styles from an address on the network, which the guard cannot read";

/** An address on the network, also one without its scheme. */
export const isNetworkAddress = (address: string): boolean => /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(address);

/** Does this `allow` value of a frame let it use the camera, the microphone or the screen? */
export const allowsCapture = (value: string): boolean => /(?:^|;)\s*(?:camera|microphone|display-capture)\b(?!\s*'none')/i.test(value);

// A tag, with `>` inside a quoted value.
const TAG = /<\/?[A-Za-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/g;

/** What a tag turns on by itself: capture by a file input or a frame, or a load from the network. */
export function tagFindings(text: string): string[] {
  return [...text.matchAll(TAG)].flatMap(([tag]) => {
    const name = /^<([A-Za-z][\w-]*)/.exec(tag)?.[1]?.toLowerCase();
    const attributes = new Map([...tag.matchAll(/\s([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map((m) => [m[1]!.toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? "")]));
    if (name === "input") return attributes.has("capture") ? [CAPTURE_FINDING] : [];
    if (name === "iframe") return allowsCapture(attributes.get("allow") ?? "") ? [FRAME_FINDING] : [];
    const loads = name === "script" ? attributes.get("src") : name === "link" && /stylesheet|preload/i.test(attributes.get("rel") ?? "") ? attributes.get("href") : undefined;
    return loads !== undefined && isNetworkAddress(loads) ? [NETWORK_FINDING] : [];
  });
}

// The named entities that could stand in or between the words of a load name, or in markup. No named entity
// is a letter or a digit of ASCII, so every other one cannot take part in a name and stays as written.
const NAMED: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", semi: ";", sol: "/",
  nbsp: " ", NonBreakingSpace: " ", ensp: " ", emsp: " ", emsp13: " ", emsp14: " ", numsp: " ", puncsp: " ",
  thinsp: " ", ThinSpace: " ", hairsp: " ", VeryThinSpace: " ", MediumSpace: " ", ThickSpace: " ", Tab: "\t", NewLine: "\n",
  hyphen: "-", dash: "-", ndash: "-", mdash: "-", minus: "-", lowbar: "_", UnderBar: "_",
  shy: "", zwj: "", zwnj: "", NoBreak: "", ZeroWidthSpace: "", NegativeThinSpace: "", NegativeMediumSpace: "",
  NegativeThickSpace: "", NegativeVeryThinSpace: "", ApplyFunction: "", af: "", InvisibleTimes: "", it: "", InvisibleComma: "", ic: "",
};

const codePoint = (n: number): string => (n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd");

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#(\d+);?|([A-Za-z][A-Za-z0-9]*);|(nbsp|shy|amp|lt|gt|quot))/g, (all, hex?: string, dec?: string, name?: string, bare?: string) => {
    if (hex !== undefined) return codePoint(parseInt(hex, 16));
    if (dec !== undefined) return codePoint(Number(dec));
    const key = name ?? bare!;
    return Object.hasOwn(NAMED, key) ? NAMED[key]! : all;
  });
}

// Elements that sit inside a word without breaking it.
const INLINE = /^<\/?(?:a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strong|sub|sup|time|tspan|u|var|wbr)(?![\w-])/i;

/** HTML or SVG without its scripts and styles: tags, attributes and the text a reader sees. */
export function scanMarkup(source: string): string[] {
  const attributes = decodeEntities(source);
  const shown = decodeEntities(source.replace(TAG, (tag) => (INLINE.test(tag) ? "" : " ")));
  const apis = [...attributes.matchAll(/[A-Za-z]+/g)].map((m) => m[0]).filter((word) => apiRule(word)).map((word) => `${word} (${apiRule(word)})`);
  return [...apis, ...loadFindings(attributes), ...loadFindings(shown), ...tagFindings(source)];
}

// A comment, a string, an escape or one other character.
const CSS_TOKEN = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\(?:\r\n|[\s\S])|[^"\\\n])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\n])*'|\\(?:\r\n|[\s\S])|[\s\S]/g;

/** CSS escapes as CSS reads them: hex digits (with the one space that ends them), a line continuation, a character. */
const unescapeCss = (text: string): string =>
  text.replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\r\n\f])|([\s\S]))/g, (_, hex?: string, newline?: string, other?: string) => (hex !== undefined ? codePoint(parseInt(hex, 16)) : newline !== undefined ? "" : other!));

export function scanCss(source: string): string[] {
  let text = "";
  // Strings that stand side by side show as one.
  const runs: string[] = [""];
  for (const [token] of source.matchAll(CSS_TOKEN)) {
    const comment = token.startsWith("/*");
    text += comment ? " " : token;
    if (/^["']./s.test(token)) runs[runs.length - 1] += unescapeCss(token.slice(1, -1));
    else if (!comment && !/^\s$/.test(token)) runs.push("");
  }
  const network = /@import\s*(?:url\(\s*)?["']?\s*(?:https?:)?\/\//i.test(text) ? [NETWORK_FINDING] : [];
  return [...loadFindings(unescapeCss(text)), ...runs.flatMap(loadFindings), ...network];
}

export function scanJson(source: string): string[] {
  const texts: string[] = [];
  JSON.parse(source, (key, value: unknown) => {
    texts.push(key, typeof value === "string" ? value : "");
    return value;
  });
  return texts.flatMap(loadFindings);
}
