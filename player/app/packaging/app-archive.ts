// The app's files in a package: one archive (app.asar) instead of a folder, and its hash where the
// framework looks for it (the macOS property list, a resource of the Windows executable; it has no such
// check on Linux). harden-package.ts makes both; check-package.ts makes them again for its own copy.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPackage, extractAll, getRawHeader, uncache } from "@electron/asar";
import { NtExecutable, NtExecutableResource } from "resedit";
import { APP_NAME } from "./names.ts";

export interface Package {
  readonly system: "linux" | "darwin" | "win32";
  /** What is started. */
  readonly executable: string;
  /** What the framework's settings are in: the executable, or the .app folder. */
  readonly target: string;
  /** The folder with the app's archive. */
  readonly resources: string;
}

/** A package that name-package.ts has named, in the form of whichever system it is for. */
export function packageAt(root: string): Package {
  const bundle = join(root, `${APP_NAME}.app`);
  if (existsSync(bundle)) return { system: "darwin", executable: join(bundle, "Contents", "MacOS", APP_NAME), target: bundle, resources: join(bundle, "Contents", "Resources") };
  const exe = join(root, `${APP_NAME}.exe`);
  const windows = existsSync(exe);
  const executable = windows ? exe : join(root, APP_NAME);
  if (!existsSync(executable)) throw new Error(`no ${APP_NAME} in ${root}`);
  return { system: windows ? "win32" : "linux", executable, target: executable, resources: join(root, "resources") };
}

export const archiveOf = (p: Package): string => join(p.resources, "app.asar");

/** What the framework compares: the hash of the archive's header, which holds the hash of every file. */
export const headerHash = (archive: string): string => createHash("sha256").update(getRawHeader(archive).headerString).digest("hex");

/** An XML property list with the archive's hash in it, in the place of an earlier one. */
export function plistWithHash(xml: string, hash: string): string {
  const bare = xml.replace(/\s*<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>[^<]*<\/key>\s*<dict>[^]*?<\/dict>\s*<\/dict>/, "");
  if (!/<plist[^>]*>\s*<dict>/.test(bare) || bare.includes("ElectronAsarIntegrity")) throw new Error("cannot set the archive's hash");
  const entry = `\n\t<key>ElectronAsarIntegrity</key>\n\t<dict>\n\t\t<key>Resources/app.asar</key>\n\t\t<dict>\n\t\t\t<key>algorithm</key>\n\t\t\t<string>SHA256</string>\n\t\t\t<key>hash</key>\n\t\t\t<string>${hash}</string>\n\t\t</dict>\n\t</dict>`;
  return bare.replace(/(<plist[^>]*>\s*<dict>)/, (dict) => dict + entry);
}

/** The Windows executable with the archive's hash as a resource. */
export function executableWithHash(data: Buffer, hash: string): Buffer {
  const exe = NtExecutable.from(data);
  const resources = NtExecutableResource.from(exe);
  // The framework finds it whatever the case; the system keeps such names in capitals.
  const [type, id] = ["INTEGRITY", "ELECTRONASAR"];
  resources.entries = resources.entries.filter((e) => e.type !== type || e.id !== id);
  const bin = new Uint8Array(Buffer.from(JSON.stringify([{ file: "resources\\app.asar", alg: "SHA256", value: hash }]))).buffer;
  resources.entries.push({ type, id, lang: 1033, codepage: 1200, bin });
  resources.outputResource(exe);
  return Buffer.from(exe.generate());
}

/** Makes `folder` the package's app: the archive, its hash, and nothing beside it. */
export async function putApp(p: Package, folder: string): Promise<void> {
  const archive = archiveOf(p);
  rmSync(archive, { force: true });
  await createPackage(folder, archive);
  // The tool remembers the header of an archive that it has read, by its path.
  uncache(archive);
  const hash = headerHash(archive);
  if (p.system === "darwin") {
    const plist = join(p.target, "Contents", "Info.plist");
    writeFileSync(plist, plistWithHash(readFileSync(plist, "utf8"), hash));
  } else if (p.system === "win32") writeFileSync(p.executable, executableWithHash(readFileSync(p.executable), hash));
}

/** The app's files, unpacked into `folder`. */
export const takeApp = (p: Package, folder: string): void => extractAll(archiveOf(p), folder);

/**
 * macOS: signs the framework again without an identity, as its own build is. The settings are in that
 * one file, and an arm64 Mac runs no file that was changed after it was signed. The framework's build for
 * Intel has no signature and needs none, so it stays without. The executable itself is
 * unchanged and keeps its signature: the keychain knows the app by it, and would ask the person again
 * after each update if it were a new one. Signing with an identity replaces all of these, and goes last
 * too: after the names, the archive's hash and the framework's settings.
 */
export function signAdHoc(p: Package): void {
  if (p.system !== "darwin" || process.platform !== "darwin") return;
  const framework = join(p.target, "Contents", "Frameworks", "Electron Framework.framework");
  if (spawnSync("codesign", ["--display", framework]).status !== 0) return;
  execFileSync("codesign", ["--sign", "-", "--force", "--preserve-metadata=entitlements,flags,runtime", framework], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--strict", framework], { stdio: "inherit" });
}
