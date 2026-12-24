// The site's router: which page an address shows, the frame around it, and the way back after
// a sign-in. The page that asked is kept in memory only (never in storage), and only as a path of
// this site or an entry of the fixed table of other pages (core/routes.ts). A page of the site
// is opened in place; another page (the companion at /control) is loaded. Whether anyone is
// signed in is also kept in memory only (core/session-seen.ts).
import { entryBackOf, PLAY_PATH, pageOf, returnPathOf } from "./core/routes.ts";
import { NOTICES } from "./core/sign-in-model.ts";
import type { Notice, SignInView } from "./core/sign-in-model.ts";
import { fragmentOf } from "./core/link-token.ts";
import { afterNotSignedIn } from "./core/session-seen.ts";
import type { Session } from "./core/session-seen.ts";
import { isClassbeatError } from "./core/classbeat-start-model.ts";
import { call } from "./net/api.ts";
import { passkeySupported } from "./net/passkey.ts";
import { notFound, offlinePlate, serverPlate, tooManyPlate } from "./pages/errors.ts";
import { viewOf } from "./pages/class-views.ts";
import { classbeatErrorPage } from "./pages/classbeat-error.ts";
import { signedInPage } from "./pages/signed-in.ts";
import type { SignedInEnv } from "./pages/signed-in.ts";
import { clearDeleted } from "./pages/deleted-note.ts";
import { DOWNLOAD_TITLE, downloadPage } from "./pages/download.ts";
import { signInPage } from "./pages/sign-in.ts";
import type { SignInEnv } from "./pages/sign-in.ts";
import { inPlace, onBroughtBack } from "./ui/brought-back.ts";
import { frame, PRODUCT } from "./ui/shell.ts";

/**
 * Where a sign-in goes back to: a page of this site, or another page that has to be loaded. An
 * entry of the table read from a sign-in fragment also keeps its name (`control[.CODE]`), which
 * a link request carries (ADR 0006, decision 5).
 */
let returnTo: { readonly to: string; readonly load: boolean; readonly entry?: string } | null = null;
let shown = 0;
let session: Session = "unknown";

const noticeOf = (state: unknown): Notice | undefined => {
  const n = typeof state === "object" && state !== null ? (state as { notice?: unknown }).notice : undefined;
  return NOTICES.find((x) => x === n);
};

/** Opens a page of this site. A notice (signed out, session ended, deleted) goes with it. */
export function go(path: string, notice?: Notice): void {
  history.pushState(notice ? { notice } : null, "", path);
  render("heading");
}

/** A 401: Sign in, with "Your session ended" only if this page saw a session (a first visitor did not). */
function notSignedIn(): void {
  session = afterNotSignedIn(session);
  go("/sign-in", session === "ended" ? "ended" : undefined);
}

/** Signed out or deleted by the person: nobody is signed in, and nothing "ended". */
function left(notice: Notice): void {
  returnTo = null;
  session = "unknown";
  go("/sign-in", notice);
}

async function signOut(main: HTMLElement): Promise<void> {
  const answer = await call("POST", "sign-out");
  if (answer.kind === "ok") return left("signed-out");
  main.querySelector(".plate")?.remove();
  const retry = (): void => void signOut(main);
  const p = answer.kind === "offline" ? offlinePlate(retry) : answer.kind === "too_many" ? tooManyPlate(answer.retryAfter, retry) : serverPlate(retry);
  const head = main.querySelector("h1");
  if (head) head.after(p);
  else main.prepend(p);
  p.focus();
}

function render(focus: "heading" | "none"): void {
  const ticket = (shown += 1);
  const page = pageOf(location.pathname);
  if (page.kind === "redirect") {
    history.replaceState(history.state, "", page.to);
    return render(focus);
  }
  if (page.kind === "sign-in") return signIn(ticket, focus);
  if (page.kind === "download") {
    // Public: the header of a signed-out page, whoever is looking.
    document.title = `${DOWNLOAD_TITLE} · ${PRODUCT}`;
    void downloadPage(frame({}), { current: () => ticket === shown, reload: () => location.reload() });
    if (focus === "heading") document.querySelector<HTMLElement>("main h1")?.focus();
    return;
  }
  if (page.kind === "not-found") {
    document.title = `Page not found · ${PRODUCT}`;
    // "Sign out" only when the page already knows someone is signed in: nothing is asked to find out.
    const main: HTMLElement = frame(session === "in" ? { nav: null, onSignOut: () => void signOut(main) } : {});
    notFound(main);
  } else {
    document.title = `${page.title} · ${PRODUCT}`;
    const main = frame({ nav: page.nav, onSignOut: () => void signOut(main) });
    const asked = returnPathOf(location.pathname, location.search);
    const env: SignedInEnv = {
      current: () => ticket === shown,
      open: (path) => go(path),
      signedInSeen: () => (session = "in"),
      sessionEnded: () => {
        returnTo = asked === null ? null : { to: asked, load: false };
        notSignedIn();
      },
      signOut: () => void signOut(main),
      signedOut: () => left("signed-out"),
      deleted: () => left("deleted"),
    };
    signedInPage(main, page, env, viewOf(page, env));
  }
  if (focus === "heading") document.querySelector<HTMLElement>("main h1")?.focus();
}

/** The sign-in page, or what classbeat's refusal (`#error=classbeat`) means once `GET me` answered. */
function signIn(ticket: number, focus: "heading" | "none"): void {
  // The token leaves the address bar before anything else happens (ADR 0002, section 4, step 5).
  // The fragment may name an entry to return to (/control), after a token or alone (ADR 0006,
  // decision 4): kept in memory, also after a refused link. Only the exact `#error=classbeat` is
  // read as classbeat's refusal (ADR 0010, section 2); any other `#error=` is ignored.
  const fragment = fragmentOf(location.hash);
  const classbeatError = isClassbeatError(location.hash);
  let entry: ReturnType<typeof entryBackOf> = null;
  if (fragment.kind === "token") entry = fragment.back ?? null;
  else if (fragment.kind === "none") entry = entryBackOf(location.hash);
  if (entry !== null) returnTo = { to: entry.path, load: true, entry: entry.field };
  if (location.hash || location.search) history.replaceState(history.state, "", "/sign-in");
  document.title = `Sign in · ${PRODUCT}`;
  const main = frame({ narrow: true });
  const signedIn = (): void => {
    const back = returnTo ?? { to: "/classes", load: false };
    returnTo = null;
    if (back.load) location.assign(back.to);
    else go(back.to);
  };
  // Only an entry read from a sign-in fragment goes with a link request, never a path (ADR 0006, decision 5).
  const returnEntry = (): string | null => returnTo?.entry ?? null;
  const env: SignInEnv = { passkey: passkeySupported(), signedIn, returnEntry, askedFor: () => returnTo?.to ?? null };
  if (classbeatError) {
    classbeatErrorPage(main, {
      current: () => ticket === shown,
      signIn: (plate) => signInPage(main, { screen: "form", email: "", plate }, env, null, "auto"),
      signedInFrame: () => {
        document.title = `Confirm it is you · ${PRODUCT}`;
        session = "in";
        const inner = frame({ nav: null, onSignOut: () => void signOut(inner) });
        return inner;
      },
      sessionEnded: notSignedIn,
    });
    return;
  }
  const start: SignInView =
    fragment.kind === "token" ? { screen: "link", busy: false } : fragment.kind === "broken" ? { screen: "form", email: "", plate: { kind: "link-refused" } } : { screen: "form", email: "", notice: noticeOf(history.state) };
  signInPage(main, start, env, fragment.kind === "token" ? fragment.token : null, fragment.kind === "token" ? "auto" : focus);
}

function onClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (!(a instanceof HTMLAnchorElement) || a.target) return;
  if (a.classList.contains("skip")) {
    e.preventDefault();
    document.querySelector<HTMLElement>("main")?.focus();
    return;
  }
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  // The web player page is not a page of this site: the browser loads it in full (ADR 0008, section 3).
  if (url.pathname === PLAY_PATH) return;
  e.preventDefault();
  go(url.pathname + url.search);
}

/** A new page life, on a load and when the browser brings the page back: nothing is known of who is signed in. */
function fresh(): void {
  session = "unknown";
  returnTo = null;
  clearDeleted();
  // A note kept in the history entry outlives the page's life: it goes.
  if (history.state !== null) history.replaceState(null, "");
  render("none");
}

export function start(): void {
  document.addEventListener("click", onClick);
  window.addEventListener("popstate", () => render("heading"));
  // Only a page that waits for an answer has a place to hold: the others are drawn whole at once.
  onBroughtBack(() => (pageOf(location.pathname).kind === "signed-in" ? inPlace(fresh) : fresh()));
  fresh();
}
