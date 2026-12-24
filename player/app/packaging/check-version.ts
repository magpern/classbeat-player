// The version part of the package check (issue #1309): what the system itself reads from the package is
// compared with the version asked for. What the started app says is compared by version.ts.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { otherThan, systemDetails } from "./version.ts";
import type { PackageVersion } from "./version.ts";

const WINDOWS =
  "$v = (Get-Item -LiteralPath $env:PACKAGE_CHECK_EXE).VersionInfo; $v.ProductVersion; $v.FileVersion; " +
  "'{0}.{1}.{2}.{3}' -f $v.ProductMajorPart, $v.ProductMinorPart, $v.ProductBuildPart, $v.ProductPrivatePart; " +
  "'{0}.{1}.{2}.{3}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart, $v.FilePrivatePart";

function read(exe: string): string[] {
  if (process.platform === "darwin") {
    const plist = join(dirname(exe), "..", "Info.plist");
    return ["CFBundleShortVersionString", "CFBundleVersion"].map((key) => execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim());
  }
  if (process.platform === "win32") {
    const env = { ...process.env, PACKAGE_CHECK_EXE: exe };
    return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS], { encoding: "utf8", env }).trim().split(/\r?\n/);
  }
  return [];
}

/** Fails unless the system reads the version asked for, or if it would take another one for it too. */
export function checkSystemVersion(exe: string, want: PackageVersion): void {
  const got = read(exe);
  const same = (v: PackageVersion): boolean => got.join("|") === systemDetails(process.platform, v).join("|");
  if (!same(want)) throw new Error(`the system reads the version ${got.join(", ")}, not ${want.text}`);
  if (got.length > 0 && same(otherThan(want))) throw new Error("the check cannot tell one version from another");
  console.log("the version asked for:", want.text, "- the system reads:", got.join(", ") || "none on this system");
}
