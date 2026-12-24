// The framework's build settings ("fuses") that a package carries, written into its executable by
// harden-package.ts and read back from the finished archive by check-hardening.ts. The list is whole: a
// framework version with one more is refused by both, until it is decided here.
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from "@electron/fuses";

export const FUSES: Readonly<Record<FuseV1Options, boolean>> = {
  // The executable is the app and never a plain Node.
  [FuseV1Options.RunAsNode]: false,
  // The app sets no cookie; if a page ever does, it is kept encrypted with a key in the system's keychain.
  [FuseV1Options.EnableCookieEncryption]: true,
  // NODE_OPTIONS and NODE_EXTRA_CA_CERTS do nothing.
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  // --inspect and its like do nothing.
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  // The app's files are compared with the hashes in the executable (macOS, Windows; the framework has no such check on Linux).
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  // The app is loaded from that one file and from no folder beside it.
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  // Off, as in the framework: it asks for a start snapshot of the app's own, and the app has none.
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  // On: without it the framework reads no page out of the app's archive. What it gives a page beside that, the app
  // refuses by itself: each page's policy allows no request, frame or worker (web-preferences.ts), and the session
  // cancels every request but the app's own files (hardening.ts). Off needs pages from a scheme of the app's own.
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: true,
  // On, as in the framework: how the engine catches a WebAssembly access out of bounds. Off, it checks in code instead; both are safe.
  [FuseV1Options.WasmTrapHandlers]: true,
};

const nameOf = (i: number): string => FuseV1Options[i] ?? `setting ${i}`;

/** `target`: the executable, or the .app folder on macOS. */
export async function writeFuses(target: string, fuses: Readonly<Record<FuseV1Options, boolean>> = FUSES): Promise<void> {
  await flipFuses(target, { version: FuseVersion.V1, strictlyRequireAllFuses: true, ...fuses });
}

/** What is not as `FUSES` says in the framework at `target`: a setting with another value, missing, or not known here. */
export async function wrongFuses(target: string): Promise<string[]> {
  const { version, ...wire } = (await getCurrentFuseWire(target)) as unknown as { version: string } & Record<string, number>;
  if (version !== FuseVersion.V1) return [`version ${version}`];
  const every = new Set([...Object.keys(FUSES), ...Object.keys(wire)].map(Number));
  return [...every].filter((i) => wire[i] !== ((FUSES as Record<number, boolean | undefined>)[i] ? FuseState.ENABLE : FuseState.DISABLE) || !(i in FUSES)).map(nameOf);
}
