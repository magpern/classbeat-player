// Hardens a package that name-package.ts has named: the app's files in one archive with its hash in the
// executable, the framework's build settings (fuses.ts), and on macOS a signature that fits the changed
// files. scripts/package-desktop.sh runs it on the folder it is about to archive, and
// check-hardening.ts reads all of it back from the archive. Nothing of the tools is in the package.
// Usage: node packaging/harden-package.ts <package folder>
import { rmSync } from "node:fs";
import { join } from "node:path";
import { packageAt, putApp, signAdHoc } from "./app-archive.ts";
import { writeFuses } from "./fuses.ts";

const root = process.argv[2];
if (root === undefined) throw new Error("usage: harden-package.ts <package folder>");
const p = packageAt(root);
const folder = join(p.resources, "app");
await putApp(p, folder);
rmSync(folder, { recursive: true });
await writeFuses(p.target);
signAdHoc(p);
