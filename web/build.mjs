// Builds dist/: the room screen (main.js, main.css, the fonts) and the harness page that runs it
// on recorded snapshots (harness.js), the website in dist/site/ (index.html, site.js, site.css,
// the fonts), the web player page in dist/site/play/ (index.html, play.js, three stylesheets, its
// fonts), served at /play, and the handlebar companion page in dist/control/ (index.html, companion.js,
// companion.css, its fonts), served at /control, and the rider page in dist/j/ (index.html,
// rider.js, rider.css, its fonts), served at /j. Bundled with the pinned esbuild; nothing is
// fetched at run time, fonts included.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { PRELOADS, withPreloads } from "./src/design/preload.ts";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/site/play", { recursive: true });

const common = {
  bundle: true,
  format: "iife",
  target: "chrome130",
  loader: { ".woff2": "file" },
  assetNames: "fonts/[name]",
  logLevel: "warning",
  legalComments: "none",
};

/** Copies a page's HTML to dist/, with the font it asks for first (src/design/preload.ts). */
function page(source, folder, fontBase) {
  const tokens = readFileSync("src/design/tokens.css", "utf8");
  writeFileSync(`dist/${folder}/index.html`, withPreloads(readFileSync(source, "utf8"), tokens, PRELOADS[folder], fontBase));
}

await build({ ...common, entryPoints: ["src/main.ts", "src/harness.ts"], outdir: "dist" });
copyFileSync("src/harness.html", "dist/harness.html");

// The website: one script and one stylesheet from its own origin, served at the site's root.
await build({ ...common, entryPoints: { site: "src/site/main.ts" }, outdir: "dist/site", publicPath: "/" });
copyFileSync("src/site/index.html", "dist/site/index.html");
// The download page's release data (docs/design/download.md): one JSON file, fixed when the site is
// built and read by the page from its own origin. A release replaces this file before the build.
copyFileSync("src/site/releases.json", "dist/site/releases.json");

// The web player page (ADR 0008): its own script, three stylesheets (the always-on tokens, the picker's
// and the room screen's, which index.html switches between) and the fonts under /play/ in the site's
// output, served wherever and however dist/site/ is. Fonts load from its own origin, nothing else.
await build({
  ...common,
  entryPoints: { play: "src/play/main.ts", base: "src/play/base.css", page: "src/play/page.css", room: "src/play/room.css" },
  outdir: "dist/site/play",
  publicPath: "/play/",
});
page("src/play/index.html", "site/play", "/play/fonts/");

// The handlebar companion: its own script and stylesheet under /control/, fonts beside them.
await build({ ...common, entryPoints: { companion: "src/companion/main.ts" }, outdir: "dist/control" });
page("src/companion/index.html", "control", "/control/fonts/");

// The rider page: its own script and stylesheet under /j/, fonts beside them.
await build({ ...common, entryPoints: { rider: "src/rider/main.ts" }, outdir: "dist/j" });
page("src/rider/index.html", "j", "/j/fonts/");
