// The one resend after a busy answer (ADR 0002, section 10): a 429 or a 503 whose `Retry-After` is at
// most 1 s, as `busyResendAfter` decides. Shared by the three sign-in requests
// that may meet one: the signed passkey answer, the link completion and the passkey addition. The
// body lives only in this call, for that one resend: never kept, never logged. The page keeps its
// waiting state through the wait, since it draws nothing new until this returns.
import type { Answer } from "../core/answer.ts";
import { whileHere } from "../core/page-life.ts";
import { busyResendAfter } from "../core/sign-in-model.ts";
import { call } from "./api.ts";
import type { Method } from "./api.ts";

/** Sends once; after a busy answer, waits its `Retry-After` and sends the same body once more. Whatever that brings is the answer. */
export async function callResendingOnce(method: Method, route: string, body: unknown): Promise<Answer> {
  const first = await call(method, route, body);
  const wait = busyResendAfter(first);
  if (wait === null) return first;
  await whileHere(new Promise<void>((done) => setTimeout(done, wait * 1000)));
  return call(method, route, body);
}
