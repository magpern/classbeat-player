// What the keychain entry holds, as text before encryption: the device token, the account's
// email (for display only; null for an account with none), the account's stable id (null while it is
// not known) and the server that issued the token. Pure. The token is used with that server only.
import { parseBackendOrigin } from "./origin.ts";
import { accountEmail, accountIdOf, isDeviceToken } from "./protocol.ts";

export interface PairingRecord {
  readonly origin: string;
  readonly token: string;
  readonly email: string | null;
  /** Whose everything stored on this computer is (ADR 0002, section 6); null until the server has said it. */
  readonly accountId: string | null;
}

export const MAX_RECORD_BYTES = 16 * 1024;

export const recordText = (r: PairingRecord): string => JSON.stringify({ v: 1, origin: r.origin, token: r.token, email: r.email, ...(r.accountId === null ? {} : { account_id: r.accountId }) });

export function parseRecord(text: string, allowLoopbackHttp: boolean): PairingRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { v, origin, token, email, account_id: accountId } = raw as Record<string, unknown>;
  const parsed = parseBackendOrigin(origin, allowLoopbackHttp);
  const shown = accountEmail(email);
  if (v !== 1 || !parsed.ok || parsed.origin !== origin || !isDeviceToken(token) || shown === undefined) return null;
  // A record kept before the id existed has none; a malformed one is as good as none. The pairing stays.
  return { origin: parsed.origin, token, email: shown, accountId: accountIdOf(accountId) };
}
