// The browser's address bar on the rider page: what it holds is only ever the bare class code.
import { riderAddress } from "./core/address.ts";

/**
 * The class code in the address, with the address made to hold at most `/j#<code>` (core/address.ts):
 * a query string, a control code or any other fragment is replaced in place, so it stays in neither
 * the address nor the history. `held`, in a class or while joining, is the code the address keeps,
 * which may be none (a class restored with no fragment): then the address holds no code either.
 */
export function codeInAddress(held?: { readonly code: string | null }): string | null {
  const a = riderAddress(location.pathname, location.hash);
  const target = held === undefined ? a.target : held.code !== null ? `${location.pathname}#${held.code}` : location.pathname;
  if (location.href !== location.origin + target) history.replaceState(null, "", target);
  return a.join;
}
