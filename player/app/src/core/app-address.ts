// The address of every file that a page of the application may load, and who may ask for it. Pure, and the
// only place that says so (#1329, ADR 0014): the scheme's handler, the request filter, the sender checks of
// the IPC and the shell's own note of the page it shows all ask here.
//
// Each page has a host of its own in the application's own scheme, so an origin of its own:
//
//   cbp-app://list/classlist.html     cbp-app://presenter/presenter.html     cbp-app://room/room.html
//
//   - An address and an origin belong to one page, so the IPC knows which page asks.
//   - 'self' in a page's policy means that page's own files, and no other page's.
//
// An address counts only when it is, letter for letter, one of those made below from fixed names. The
// browser hands over each address in one spelling, with dots resolved and the scheme and host in small
// letters. Nothing is taken apart, decoded or joined here, so a query, a fragment, a port, an encoded or
// doubled slash and every other spelling is an address of nothing.

export const APP_SCHEME = "cbp-app";

/**
 * One privilege. `standard`: an address has a host, so each page has an origin, its relative names resolve
 * and 'self' means it. No other: the pages fetch nothing, stream nothing, start no worker, use nothing that
 * asks for a secure context, are asked for by no other origin, and obey their policies (ADR 0014).
 */
export const APP_SCHEME_PRIVILEGES: Readonly<{ standard: true }> = Object.freeze({ standard: true });

export type AppPage = "list" | "presenter" | "room";

const FONTS = ["atkinson-hyperlegible-latin-400-normal", "atkinson-hyperlegible-latin-700-normal", "big-shoulders-display-latin-600-normal", "big-shoulders-display-latin-800-normal"];
const fonts = (folder: string): string[] => FONTS.map((f) => `${folder}/${f}.woff2`);

/** Each page's document, then every other file that it may load. */
const FILES: Readonly<Record<AppPage, readonly [string, ...string[]]>> = {
  list: ["classlist.html", "classlist.js", "classlist.css", ...fonts("fonts")],
  presenter: ["presenter.html", "presenter.js", "presenter.css"],
  room: ["room.html", "room.js", "room.css", "room-scene.js", "room-scene.css", ...fonts("room-fonts")],
};

const TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  woff2: "font/woff2",
};

export interface AppFile {
  readonly page: AppPage;
  /** Its name in dist/, one of the fixed names above. */
  readonly name: string;
  readonly type: string;
  /** The page itself, not a file that it loads. */
  readonly document: boolean;
}

const PAGES = Object.keys(FILES) as AppPage[];
const originOf = (page: AppPage): string => `${APP_SCHEME}://${page}`;
const addressOf = (page: AppPage, name: string): string => `${originOf(page)}/${name}`;

const BY_ADDRESS: ReadonlyMap<string, AppFile> = new Map(
  PAGES.flatMap((page) => FILES[page].map((name, i): [string, AppFile] => [addressOf(page, name), { page, name, type: TYPES[name.slice(name.lastIndexOf(".") + 1)]!, document: i === 0 }])),
);

/** Every file of the pages, by its name in dist/: exactly what build.mjs makes for them (test/unit/app-address.test.ts). */
export const APP_FILES: readonly string[] = PAGES.flatMap((page) => FILES[page]);

/** Each page's address, the only one it is opened by. */
export const PAGE_ADDRESS: Readonly<Record<AppPage, string>> = Object.freeze({
  list: addressOf("list", FILES.list[0]),
  presenter: addressOf("presenter", FILES.presenter[0]),
  room: addressOf("room", FILES.room[0]),
});

/** Which page is at `address`, or null. */
export function pageAt(address: string): AppPage | null {
  const file = BY_ADDRESS.get(address);
  return file?.document === true ? file.page : null;
}

/** Which page a frame shows, by its address and its origin both; null when either is not that page's. */
export function pageIn(frame: { readonly url: string; readonly origin: string }): AppPage | null {
  const page = pageAt(frame.url);
  return page !== null && frame.origin === originOf(page) ? page : null;
}

export interface Asked {
  readonly url: string;
  readonly method: string;
  /** The origin of the page that asks, as the framework says it; absent when the shell itself opens an address. */
  readonly initiatorOrigin?: string | undefined;
}

/**
 * The file that a request gets, or null: nothing. Only a GET, only an address of the list, a page only when
 * the shell opens it, and any other file only for the page that it belongs to.
 */
export function appFileFor(asked: Asked): AppFile | null {
  if (asked.method !== "GET") return null;
  const file = BY_ADDRESS.get(asked.url);
  if (file === undefined) return null;
  return asked.initiatorOrigin === (file.document ? undefined : originOf(file.page)) ? file : null;
}
