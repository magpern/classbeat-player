// The server's address in a package (issue #1335), as pure rules. The release workflow hands it on in
// PLAYER_BACKEND_ORIGIN, the name of the setting that the app itself takes, and name-package.ts writes it
// into the app's manifest. The rule is the app's own (src/core/pairing/origin.ts), as a package applies it.
// Without the setting a package carries no address and says so when it is asked to pair. A setting that is
// there and is no address is refused, so that a release that lost its address is never made.
import { parseBackendOrigin } from "../src/core/pairing/origin.ts";

export const ADDRESS_SETTING = "PLAYER_BACKEND_ORIGIN";

/** The address asked for by the setting's value; null when it is not set. The value is not repeated: it could hold a password by mistake. */
export function addressFor(setting: string | undefined): string | null {
  if (setting === undefined) return null;
  const a = parseBackendOrigin(setting, false);
  if (!a.ok) throw new Error(`${ADDRESS_SETTING} is ${a.reason === "unset" ? "empty" : "not a server's address"}: it must be https://, a host in small letters and perhaps a port, and nothing more`);
  return a.origin;
}

/**
 * The phone apps' rule for a release, as the Android build and the iPhone app's guard have it (player/mobile).
 * Stricter than the desktop's about the host: no `*`, no `_`, no empty part, no address in brackets.
 * scripts/test-release-address.sh compares the three.
 */
const PHONE_ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:[1-9][0-9]{0,4})?$/;

/**
 * What the release workflow's first job hands to the builds, before any of them starts (release-address.ts):
 * a release has an address or there is no release; every other build carries none. One address goes into
 * the desktop and the phone apps, so it has to pass both rules (#1339).
 */
export function releaseAddress(publish: string | undefined, setting: string | undefined): string {
  if (publish === "false") return "";
  if (publish !== "true") throw new Error("PUBLISH must be true or false");
  const address = addressFor(setting ?? "")!;
  if (!PHONE_ORIGIN.test(address)) throw new Error(`${ADDRESS_SETTING} is not a server's address that the phone apps take: its host must be small letters, digits and hyphens, with dots between them`);
  return address;
}
