// Whether the shell starts with Chromium's sandbox (main/hardening.ts), pure. The end-to-end tests run
// an unpackaged build with --no-sandbox; a package never runs without the sandbox. Where the process
// began with that switch the sandbox cannot be had any more (Windows sets it up before the app's code
// runs), so a package starts again without the switch.

export const NO_SANDBOX_SWITCH = "no-sandbox";

export type SandboxStart =
  | { readonly do: "sandbox" }
  /** An unpackaged build in a test. */
  | { readonly do: "without" }
  /** Start again with these arguments, and end this process. Null: end it only. */
  | { readonly do: "again"; readonly args: readonly string[] | null };

/** The forms in which Chromium reads the switch, on any of the three systems. */
const FORM = /^(?:--?|\/)no-sandbox(?:=.*)?$/is;

/** `args`: the command line after the executable. */
export function sandboxStart(isPackaged: boolean, hasSwitch: boolean, args: readonly string[]): SandboxStart {
  if (!hasSwitch) return { do: "sandbox" };
  if (!isPackaged) return { do: "without" };
  const kept = args.filter((a) => !FORM.test(a));
  // The switch is there but not found: starting again would go round for ever.
  return { do: "again", args: kept.length < args.length ? kept : null };
}
