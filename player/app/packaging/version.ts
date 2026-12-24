// The version a package carries (issue #1309), as pure rules. A release's version is its tag, checked by
// scripts/check-release-tag.sh and handed on by the release workflow in PLAYER_VERSION; nothing in the
// repository holds it. Without that setting a package is a development build, says so, and is offered no
// update (src/core/update/running.ts). A setting that is there and is no version is refused, so that a
// release that lost its version is never made as a development build.
import { DEVELOPMENT } from "../src/core/update/running.ts";
import { parseVersion } from "../src/core/update/semver.ts";

export const VERSION_SETTING = "PLAYER_VERSION";

export interface PackageVersion {
  /** What the app reports, and what the system shows to people. */
  readonly text: string;
  /** Major, minor and patch, where a system takes numbers only: the macOS build number, the Windows file version. */
  readonly numbers: string;
}

/** The version asked for by the setting's value; a development build when it is not set. */
export function askedFor(setting: string | undefined): PackageVersion {
  if (setting === undefined) return { text: DEVELOPMENT, numbers: "0.0.0" };
  const v = parseVersion(setting);
  // Windows keeps each number in 16 bits.
  if (v === null || v.core.some((n) => Number(n) > 65535)) throw new Error(`${VERSION_SETTING} is not a version: ${JSON.stringify(setting)}`);
  return { text: v.text, numbers: v.core.join(".") };
}

/** Another version with the same numbers, the hardest to tell apart: for the check's must-fail case. */
export const otherThan = (v: PackageVersion): PackageVersion => ({ ...v, text: v.text === v.numbers ? `${v.numbers}-other` : v.numbers });

/** What a started package says (packaging/probe.cjs). */
export interface VersionReport {
  readonly versions: { readonly app: string; readonly updates: string };
}

/** Where a started package does not say the version asked for: the app itself, the update check. */
export const versionProblems = (r: VersionReport, want: PackageVersion): string[] =>
  (["app", "updates"] as const).filter((k) => r.versions?.[k] !== want.text).map((k) => `version (${k})`);

/** The version as the system's own details give it, in the order check-version.ts reads it. Linux has none. */
export function systemDetails(platform: string, v: PackageVersion): string[] {
  if (platform === "darwin") return [v.text, v.numbers];
  if (platform === "win32") return [v.text, v.text, `${v.numbers}.0`, `${v.numbers}.0`];
  return [];
}
