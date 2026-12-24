// Reads one file for what rules 9, 10 and 12 forbid (rule-names.ts): code in rule-scan-code.ts, the rest in
// rule-scan-markup.ts. It reads what is written in the files: a name or a text that is only put together or
// chosen while a page runs is not seen.
import { scanCode } from "./rule-scan-code.ts";
import { loadFindings, scanCss, scanJson, scanMarkup } from "./rule-scan-markup.ts";

/** Files with no text to read. A kind that is neither here nor read below fails the guard until it is added. */
export const BINARY = /\.(woff2?|ttf|otf|png|jpe?g|webp|gif|ico)$/i;

/** HTML or SVG: a script and a style in it are read as code and as CSS, so their comments are comments. */
function scanPage(source: string): string[] {
  const inside: string[] = [];
  const markup = source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (_, open: string, tag: string, body: string, close: string) => {
      inside.push(...(tag.toLowerCase() === "style" ? scanCss(body) : scanCode("inline.js", body)));
      return open + close;
    });
  return [...scanMarkup(markup), ...inside];
}

function read(fileName: string, source: string): string[] {
  if (/\.([cm]?ts|[cm]?js)$/.test(fileName)) return scanCode(fileName, source);
  if (/\.(html|svg)$/.test(fileName)) return scanPage(source);
  if (fileName.endsWith(".css")) return scanCss(source);
  if (fileName.endsWith(".json")) return scanJson(source);
  if (/\.(txt|md|webmanifest|sh)$|(^|\/)\.gitignore$/.test(fileName)) return loadFindings(source);
  return [`a kind of file the rule guard does not read (web/test/lib/rule-scan.ts)`];
}

/** What one file holds that rules 9, 10 and 12 forbid; empty when it holds nothing. */
export const ruleFindings = (fileName: string, source: string): string[] => [...new Set(read(fileName, source))];
