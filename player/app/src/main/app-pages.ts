// The answer to one request of the application's own scheme (ADR 0014): one of the files of
// core/app-address.ts, from the application's own folder, with its fixed type. Without Electron, so a test
// can drive it. The name of the file comes from that list and never from the request. Read with Node's
// own call, which in a package reads the archive and compares the file with its hash (macOS, Windows).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { appFileFor } from "../core/app-address.ts";

/** A request as `protocol.handle` gives it: the framework adds who asks. */
export type AppRequest = Pick<Request, "url" | "method"> & { readonly initiatorOrigin?: string };

/** `folder`: the application's dist/. Whatever is not to be answered fails as a network error: no status, no text. */
export async function answerAppRequest(req: AppRequest, folder: string, read: (path: string) => Promise<Uint8Array> = readFile): Promise<Response> {
  const file = appFileFor(req);
  if (file === null) return Response.error();
  try {
    const bytes = new Uint8Array(await read(join(folder, file.name)));
    return new Response(bytes, { headers: { "Content-Type": file.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
  } catch {
    return Response.error();
  }
}
