// The browser side of the suites' network guard, for every test browser of the web, the desktop app and
// the phone app, and the scene's tools. It imports no package, so each of them can use its own playwright-core.
//
// The browser is started knowing only the machine itself: no proxy (not the machine's either, which is
// where a name that no route answered would otherwise go), and every other name or address unresolvable,
// so a request is refused before anything is sent. A request refused so is noted with its address, and
// closing its context, or the browser, throws: the test fails with the name.
//
// What it does not note: what the browser does on its own without a request of the page (a favicon, a
// preconnect, a background service). Those are refused just the same.

import { MACHINE_HOSTS } from "./machine-hosts.ts";

export const OFFLINE_ARGS: readonly string[] = [
  "--no-proxy-server",
  ["--host-resolver-rules=MAP * ~NOTFOUND", ...MACHINE_HOSTS.map((host) => `EXCLUDE ${host}`)].join(", "),
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-domain-reliability",
  "--no-pings",
];

const UNRESOLVED = "ERR_NAME_NOT_RESOLVED";

interface Emitter {
  on(event: string, listener: (value: never) => void): unknown;
}
interface Closable {
  close(...args: never[]): Promise<void>;
}
interface Request {
  url(): string;
  failure(): { errorText: string } | null;
}
interface Socket {
  url(): string;
  on(event: "socketerror", listener: (error: string) => void): unknown;
}

function failWith(refused: string[]): void {
  if (refused.length > 0) throw new Error(`the test asked outside the machine: ${refused.splice(0).join(", ")}`);
}

/** Notes what `context` asks for that does not resolve, and fails its close with it. */
function watch(context: Emitter & Closable, refused: string[]): void {
  const mine: string[] = [];
  const note = (url: string): void => {
    mine.push(url);
    refused.push(url);
  };
  context.on("requestfailed", (request: Request) => {
    if (request.failure()?.errorText.includes(UNRESOLVED)) note(request.url());
  });
  context.on("page", (page: Emitter) => {
    page.on("websocket", (socket: Socket) => {
      socket.on("socketerror", (error) => {
        if (error.includes(UNRESOLVED)) note(socket.url());
      });
    });
  });
  const close = context.close.bind(context);
  context.close = async (...args: never[]) => {
    await close(...args);
    for (const url of mine) if (refused.includes(url)) refused.splice(refused.indexOf(url), 1);
    failWith(mine);
  };
}

/** Starts a browser with `launch`, which adds these arguments to its own, and watches all it opens. */
export async function offlineBrowser<B extends Closable>(launch: (args: string[]) => Promise<B>): Promise<B> {
  const browser = await launch([...OFFLINE_ARGS]);
  const refused: string[] = [];
  const open = browser as unknown as { newContext(...args: unknown[]): Promise<Emitter & Closable> };
  const newContext = open.newContext.bind(browser);
  // The browser's own newPage makes its context through this too.
  open.newContext = async (...args) => {
    const context = await newContext(...args);
    watch(context, refused);
    return context;
  };
  const close = browser.close.bind(browser);
  browser.close = async (...args: never[]) => {
    await close(...args);
    failWith(refused);
  };
  return browser;
}
