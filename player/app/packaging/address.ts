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
 * What the release workflow's first job hands to the builds, before any of them starts (release-address.ts):
 * a release has an address or there is no release; every other build carries none.
 */
export function releaseAddress(publish: string | undefined, setting: string | undefined): string {
  if (publish === "false") return "";
  if (publish !== "true") throw new Error("PUBLISH must be true or false");
  return addressFor(setting ?? "")!;
}
