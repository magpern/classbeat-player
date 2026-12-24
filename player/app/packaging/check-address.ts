// The part of check-package.ts that holds the server's address in a package (issue #1335): started with no
// setting at all, the app pairs with the address in the build, and with none it asks no server. The address
// is this script's own server on loopback. It speaks no TLS and has no certificate, so an attempt ends in
// "could not be reached"; that the app came to it, and in TLS, is seen here. The whole pairing with an
// address from the build is in test/unit/server-address.test.ts.
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { NOTICE_TEXT } from "../src/core/pairing/view.ts";
import { ADDRESS_SETTING } from "./address.ts";
import type { Package } from "./app-archive.ts";
import { probedCopy } from "./check-hardening.ts";
import { problems } from "./report.ts";
import type { Report } from "./report.ts";
import type { PackageVersion } from "./version.ts";

export interface LocalServer {
  /** The same server as a development run may use it, and as a package does. */
  readonly origin: string;
  readonly https: string;
  /** How each connection since the last call began. */
  readonly taken: () => string[];
  readonly close: () => void;
}

/** What a connection's first bytes are: a TLS handshake or something else. */
export const beginning = (first: Uint8Array): string => (first[0] === 0x16 && first[1] === 0x03 ? "TLS" : "not TLS");

export async function localServer(): Promise<LocalServer> {
  let seen: string[] = [];
  const server = createServer((c) => {
    c.on("error", () => undefined);
    c.once("data", (first) => {
      seen.push(beginning(first));
      c.destroy();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin: `http://${at}`,
    https: `https://${at}`,
    taken: () => {
      const was = seen;
      seen = [];
      return was;
    },
    close: () => server.close(),
  };
}

/** What is wrong with what the app did when it was started with no setting: `reaches` is whether its build has an address that a package takes. */
export function addressProblems(r: Report, taken: readonly string[], reaches: boolean): string[] {
  const out: string[] = [];
  if (r.variablesAtStart.includes(ADDRESS_SETTING)) out.push("it was given the setting");
  if (r.asStarted !== (reaches ? NOTICE_TEXT.unreachable : NOTICE_TEXT.no_server)) out.push(`it said: ${r.asStarted}`);
  if (reaches ? taken.length === 0 || taken.some((t) => t !== "TLS") : taken.length > 0) out.push(`the server saw: ${taken.join(", ") || "nothing"}`);
  return out;
}

/** Started with no setting: with the server's address in the build, with one that a package does not take, and with none. */
export async function addressCounts(p: Package, work: string, version: PackageVersion, server: LocalServer, start: () => Promise<Report>): Promise<void> {
  for (const [address, reaches] of [[server.https, true], [server.origin, false], [null, false]] as const) {
    await probedCopy(p, work, version, address);
    server.taken();
    const report = await start();
    const taken = server.taken();
    console.log(`with ${address ?? "no address"} in the build and no setting, pairing says "${report.asStarted}"; the server saw: ${taken.join(", ") || "nothing"}`);
    const wrong = [...addressProblems(report, taken, reaches), ...problems(report, process.platform)];
    if (wrong.length > 0) throw new Error(`not as a package must be with ${address ?? "no address"} in the build: ${wrong.join(", ")}`);
    if (addressProblems(report, taken, !reaches).length !== 2) throw new Error("the check cannot tell an address from none");
  }
}
