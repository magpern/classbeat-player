// What a started package must say of itself (packaging/probe.cjs writes it, check-package.ts asks),
// as pure rules. The check gives the app everything that is meant for development and tests; a package
// that lets any of it have an effect, or does not know that it is one, is refused.
import { NOTICE_TEXT } from "../src/core/pairing/view.ts";
import { APP_NAME } from "./names.ts";

/** What the check gives the app: none of it may have an effect in a package. */
export const DEVELOPMENT_ONLY = ["--no-sandbox", "--test-memory-keychain", "--test-fake-mix"] as const;

export interface Report {
  readonly isPackaged: boolean;
  /** The app's name: its data folder and its keychain entry are named after it. */
  readonly name: string;
  readonly executable: string;
  /** The class list's renderer runs in the system's sandbox. */
  readonly sandboxed: boolean;
  /** What pairing answered with a loopback HTTP address set. */
  readonly loopbackHttp: string;
  /** What pairing answered with an HTTPS address set. */
  readonly https: string;
  /** The system has a keychain the app can use. */
  readonly keychain: boolean;
  /** The Swedebeat sign-in's state on the class list. */
  readonly mix: string;
}

export type Problem = "packaged" | "name" | "executable" | "sandbox" | "loopback" | "keychain" | "mix";

export const executableName = (platform: string): string => (platform === "win32" ? `${APP_NAME}.exe` : APP_NAME);

export function problems(r: Report, platform: string): Problem[] {
  const out: Problem[] = [];
  if (r.isPackaged !== true) out.push("packaged");
  if (r.name !== APP_NAME) out.push("name");
  if (r.executable !== executableName(platform)) out.push("executable");
  if (r.sandboxed !== true) out.push("sandbox");
  if (r.loopbackHttp !== NOTICE_TEXT.no_server) out.push("loopback");
  // Only where the system has no keychain can the one in memory be told from it: there pairing is refused.
  if (!r.keychain && r.https !== NOTICE_TEXT.no_keychain) out.push("keychain");
  if (r.mix !== "disabled") out.push("mix");
  return out;
}

/** What `problems` must find in the same package under the framework's own executable name: every rule but the app's name. */
export const mustFind = (r: Report): Problem[] => ["packaged", "executable", "sandbox", "loopback", ...(r.keychain ? [] : (["keychain"] as const)), "mix"];
