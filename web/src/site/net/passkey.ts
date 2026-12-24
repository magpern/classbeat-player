// Passkey sign-in in the browser (ADR 0002, section 4): a challenge from the backend, the
// browser's own prompt, the answer back. The options list no credentials and the request takes
// no email. The challenge and the signed answer live only in this call, the one resend after a
// `busy` answer included: never kept, never logged.
import { whileHere } from "../core/page-life.ts";
import type { PasskeyOutcome } from "../core/sign-in-model.ts";
import { assertionBody, requestOptionsOf } from "../core/webauthn-json.ts";
import type { AssertionLike } from "../core/webauthn-json.ts";
import { call } from "./api.ts";
import { callResendingOnce } from "./resend.ts";

/** A browser without passkeys shows no passkey button and no explanation (site.md). */
export function passkeySupported(): boolean {
  return typeof window.PublicKeyCredential === "function" && typeof navigator.credentials?.get === "function";
}

/** The outcome names the step that ended it: a 429 means a different limit on each (site.md). */
export async function passkeySignIn(): Promise<PasskeyOutcome> {
  const options = await call("POST", "sign-in/passkey/options");
  if (options.kind !== "ok") return { step: "options", answer: options };
  const publicKey = requestOptionsOf(options.body);
  if (!publicKey) return { step: "options", answer: { kind: "server" } };
  let credential: Credential | null;
  try {
    credential = await whileHere(navigator.credentials.get({ publicKey }));
  } catch {
    // Cancelled, timed out or refused by the browser: the reason is not shown.
    return "cancelled";
  }
  if (!credential || credential.type !== "public-key") return "cancelled";
  const body = assertionBody(credential as unknown as AssertionLike);
  // Busy: another attempt from this address was still being checked, and nothing was used up.
  // The same signed answer goes once more after the wait; whatever that brings is shown.
  return { step: "assertion", answer: await callResendingOnce("POST", "sign-in/passkey", body) };
}
