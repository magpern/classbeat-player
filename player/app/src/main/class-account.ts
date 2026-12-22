// The open class and the account paired now. What is the paired account's (its music files, its mixes)
// is used for its own classes and for a class from a file only, and when the account changes, the class
// of the earlier one that has not started closes (core/class-owner.ts).
import { mayUse } from "../core/class-owner.ts";
import type { Controller } from "./controller.ts";
import type { LocalPlays } from "./local/local-plays.ts";
import type { PairingService } from "./pairing/service.ts";

/** `account`, for as long as the open class may use what is that account's; else null. */
export const accountForClass = (controller: Pick<Controller, "openClass">, account: () => string | null) => (): string | null => {
  const c = controller.openClass();
  const a = account();
  return c === null || mayUse(c, a) ? a : null;
};

export interface ClassAccountDeps {
  readonly pairing: Pick<PairingService, "watch">;
  readonly controller: Pick<Controller, "accountPaired">;
  readonly account: () => string | null;
  readonly localPlays: Pick<LocalPlays, "endAccount">;
  /** The open class has closed: the class list comes back. */
  readonly closed: () => void;
}

export function watchClassAccount(d: ClassAccountDeps): void {
  let before = d.account();
  d.pairing.watch(() => {
    const next = d.account();
    // Sign-out or a new pairing ends the plays of the account before.
    if (before !== null && before !== next) d.localPlays.endAccount(before);
    before = next;
    if (d.controller.accountPaired(next)) d.closed();
  });
}
