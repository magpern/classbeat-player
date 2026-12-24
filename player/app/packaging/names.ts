// The names a package of the desktop app carries (issue #1300), as pure rules: the framework's own
// names are replaced everywhere the system shows or uses them. A package whose executable keeps the
// framework's name counts as a development run (Electron's `app.isPackaged` compares that name), so
// packaging/check-package.ts starts every package and fails if the app does not know it is one.

import { BUILT_ADDRESS } from "../src/core/pairing/origin.ts";
import type { PackageVersion } from "./version.ts";

/** The executable, the process, the macOS bundle and helpers, and the app's name (its data folder and keychain entry). */
export const APP_NAME = "classbeat-player";
/** The same name as people read it: the macOS display name and the Windows file description. */
export const DISPLAY_NAME = "classbeat player";
/** The phone apps' identifier too. */
export const BUNDLE_ID = "org.classbeat.player";
/** The framework's own name, in its executable, bundle and helpers. */
export const FRAMEWORK_NAME = "Electron";
/** The framework's helper apps in Contents/Frameworks, by what follows "<name> Helper". */
export const HELPERS = ["", " (GPU)", " (Plugin)", " (Renderer)"] as const;

/** The app folder's manifest: the name, the version, the entry point and a release's server address (address.ts); everything else is bundled. */
export const manifest = (version: PackageVersion, address: string | null, main = "dist/main.cjs"): string =>
  `${JSON.stringify({ name: APP_NAME, version: version.text, main, ...(address === null ? {} : { [BUILT_ADDRESS]: address }) })}\n`;

export type PlistStrings = Readonly<Record<string, string>>;

export const mainPlist = (version: PackageVersion): PlistStrings => ({
  CFBundleDisplayName: DISPLAY_NAME,
  CFBundleExecutable: APP_NAME,
  CFBundleIdentifier: BUNDLE_ID,
  // The framework finds its helpers by this name.
  CFBundleName: APP_NAME,
  CFBundleShortVersionString: version.text,
  // Numbers only, as the system compares it.
  CFBundleVersion: version.numbers,
});

export const helperPlist = (helper: string): PlistStrings => ({
  CFBundleDisplayName: `${APP_NAME} Helper${helper}`,
  CFBundleExecutable: `${APP_NAME} Helper${helper}`,
  CFBundleIdentifier: `${BUNDLE_ID}.helper`,
  CFBundleName: `${APP_NAME} Helper${helper}`,
});

/** The names in the Windows executable's version resource. The runtime's copyright line stays as it is. */
export const windowsStrings = (version: PackageVersion): Readonly<Record<string, string>> => ({
  CompanyName: "classbeat",
  FileDescription: DISPLAY_NAME,
  FileVersion: version.text,
  InternalName: APP_NAME,
  OriginalFilename: `${APP_NAME}.exe`,
  ProductName: DISPLAY_NAME,
  ProductVersion: version.text,
});

const escaped = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** An XML property list with these top-level strings set: replaced where they are, added at the start where not. */
export function plistWith(xml: string, strings: PlistStrings): string {
  if (!/<plist[^>]*>\s*<dict>/.test(xml)) throw new Error("not an XML property list");
  let out = xml;
  for (const [key, value] of Object.entries(strings)) {
    const entry = `<key>${key}</key>\n\t<string>${escaped(value)}</string>`;
    const there = new RegExp(`<key>${key}</key>\\s*<string>[^<]*</string>`, "g");
    const found = out.match(there)?.length ?? 0;
    // The same key twice, or with a value that is no string, is a file this does not understand.
    if (found > 1 || (out.split(`<key>${key}</key>`).length - 1) !== found) throw new Error(`cannot set ${key}`);
    out = found === 1 ? out.replace(there, () => entry) : out.replace(/(<plist[^>]*>\s*<dict>)/, (dict) => `${dict}\n\t${entry}`);
  }
  return out;
}
