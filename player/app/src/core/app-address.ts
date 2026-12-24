// Which of the application's own files an address (a file: URL) means. Pure, and the only place that
// compares such addresses (#1310): the request filter, the sender checks of the IPC and the shell's own
// note of the page it shows all ask here. The same file has more than one address: the browser writes
// `~ [ ]` as they are where Node's pathToFileURL writes %7E %5B %5D. So the text is never compared; what
// it means is: the host, then each name of the path with its percent signs read once.
//
//   - What the browser never writes (a space, a control character, a backslash, a letter outside ASCII)
//     and what does not parse is refused, and so is every scheme but file:.
//   - "." and ".." are resolved first, in any spelling, as the browser does before it opens the file.
//   - A doubled slash in the path is refused: it is one more, empty name, so the address is no file of the app's.
//   - An encoded slash (%2F) is refused. An encoded backslash (%5C) is a character of a name, never a
//     separator, so it can match only a Linux or macOS folder that has one in its name.
//   - A percent sign that starts no valid UTF-8 sequence is refused. "%2541" is the name "%41", not "A".
//   - Names compare exactly, letter case included, on every system. The one exception is the drive
//     letter, because the browser writes it as a capital.
//   - The host is part of the address: a file on a server (a Windows network path) is never the file of
//     the same path on this computer or on another server. "localhost" is no host, as the URL standard has it.
//   - A query and a fragment are ignored: they do not change which file is opened.

const FONTS = ["atkinson-hyperlegible-latin-400-normal", "atkinson-hyperlegible-latin-700-normal", "big-shoulders-display-latin-600-normal", "big-shoulders-display-latin-800-normal"];
/** Every file a page of the application may load, its pages included: exactly what build.mjs makes for them (test/unit/app-address.test.ts). */
export const APP_FILES: readonly string[] = [
  ...["classlist", "presenter", "room"].flatMap((p) => [`${p}.html`, `${p}.js`, `${p}.css`]),
  "room-scene.js",
  "room-scene.css",
  ...["fonts", "room-fonts"].flatMap((d) => FONTS.map((f) => `${d}/${f}.woff2`)),
];

const AS_WRITTEN = /^[\x21-\x5b\x5d-\x7e]+$/;
const DRIVE = /^[A-Za-z]:$/;

/** The file an address means, as one text that only this module reads; null when it is refused. */
function fileOf(address: string): string | null {
  if (!AS_WRITTEN.test(address)) return null;
  try {
    const url = new URL(address);
    if (url.protocol !== "file:") return null;
    const names = url.pathname.split("/").map((n) => decodeURIComponent(n));
    // With no slash inside a name, the slashes put back below are the separators and nothing else.
    if (names.some((n) => n.includes("/"))) return null;
    if (DRIVE.test(names[1] ?? "")) names[1] = names[1]!.toUpperCase();
    return `//${url.host}${names.join("/")}`;
  } catch {
    return null;
  }
}

/** Whether both addresses mean the same file. An address that is refused is the same as none, itself included. */
export function sameFile(a: string, b: string): boolean {
  const file = fileOf(a);
  return file !== null && file === fileOf(b);
}

/** Whether `address` means one of APP_FILES in the application's folder (its address, with the slash at the end). */
export function isAppFile(address: string, folder: string): boolean {
  const file = fileOf(address);
  const dir = fileOf(folder);
  return file !== null && dir !== null && APP_FILES.some((name) => file === dir + name);
}
