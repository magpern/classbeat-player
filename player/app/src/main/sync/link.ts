// How class sync and the pairing meet: sync reads the token from the pairing for each request and
// tells it what the server said about it; the pairing tells sync when it is saved or deleted.
import { createHash } from "node:crypto";
import type { PairingService } from "../pairing/service.ts";
import type { SyncCredential, SyncService } from "./service.ts";

/**
 * Whose classes a token reads: the server and the account's stable id (ADR 0002, section 6), as a key
 * that names neither. Everything stored for an account is kept under it. The email is no part of it:
 * it can be null, it can change and it is not unique. The label keeps it apart from every key an
 * older version made from the email.
 */
export const accountKey = (origin: string, accountId: string): string => createHash("sha256").update(`account_id\n${origin}\n${accountId}`, "utf8").digest("hex");

export function credentialOf(pairing: PairingService): SyncCredential | null {
  const c = pairing.credential();
  if (c === null) return null;
  const { origin, token, accountId } = c.record;
  return { origin, token, account: accountId === null ? null : accountKey(origin, accountId), expired: c.expired };
}

/** Wires the two together, then starts sync. Call once, after the pairing has loaded. */
export function linkAndStart(pairing: PairingService, sync: SyncService): void {
  pairing.watch((change) => (change === "forgotten" || change === "replaced" ? sync.forgotten() : sync.syncNow()));
  // A cache with no pairing behind it is left over from a pairing that ended while a class played
  // and the app quit before the wipe: it is wiped now. Not when the keychain cannot be read at all,
  // where the pairing may still be there.
  if (pairing.credential() === null && pairing.keychainAvailable()) sync.forgotten();
  sync.start();
}
