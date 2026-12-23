// The font each served page asks for first (issue #1188): a preload link in its <head>, so that the
// face of its first number arrives with the page and not after its script has drawn the view. The
// file name is read from tokens.css, so the link follows a face that is renamed or added there.
// Pure: build.mjs does the reading and writing.
//
// One face a page, the one its first number is set in. Preloading more was measured and costs time:
// the fonts then take the line from the script, which the page needs before it can show anything.

/** A face by the role tokens.css gives its family, so that a family's new name is followed too. */
export interface Wanted {
  readonly token: "--face-number" | "--face-text";
  readonly weight: number;
}

/** By the page's folder in dist/. */
export const PRELOADS: Readonly<Record<"control" | "j" | "site/play", readonly Wanted[]>> = {
  control: [{ token: "--face-number", weight: 800 }],
  j: [{ token: "--face-number", weight: 800 }],
  "site/play": [{ token: "--face-number", weight: 600 }],
};

export interface Face {
  readonly family: string;
  readonly weight: number;
  /** The font file's name, without folders. */
  readonly file: string;
}

/** The `@font-face` rules of a stylesheet. */
export function fontFaces(css: string): Face[] {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]) => {
    const family = /font-family:\s*"([^"]+)"/.exec(rule)?.[1];
    const weight = /font-weight:\s*(\d+)/.exec(rule)?.[1];
    const file = /url\("(?:[^"]*\/)?([^"/]+\.woff2)"\)/.exec(rule)?.[1];
    if (!family || !weight || !file) throw new Error(`preload: a @font-face rule is not understood: ${rule.trim()}`);
    return { family, weight: Number(weight), file };
  });
}

/** The page's `html` with its links ahead of its stylesheets. `base` is where the page's fonts are served. */
export function withPreloads(html: string, css: string, wanted: readonly Wanted[], base: string): string {
  const faces = fontFaces(css);
  const files = wanted.flatMap(({ token, weight }) => {
    const family = new RegExp(`${token}:\\s*"([^"]+)"`).exec(css)?.[1];
    const found = faces.filter((f) => f.family === family && f.weight === weight);
    if (!found.length) throw new Error(`preload: no face for ${token} at weight ${weight}`);
    return found.map((f) => f.file);
  });
  // A font is fetched in CORS mode even from the page's own origin: without `crossorigin` the
  // preloaded copy is not the one the stylesheet asks for, and the file is loaded twice.
  const links = [...new Set(files)].map((file) => `<link rel="preload" href="${base}${file}" as="font" type="font/woff2" crossorigin>\n`).join("");
  const at = html.indexOf('<link rel="stylesheet"');
  if (at < 0) throw new Error("preload: the page links no stylesheet");
  return html.slice(0, at) + links + html.slice(at);
}
