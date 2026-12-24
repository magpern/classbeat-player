// The first module that main.ts loads: a package goes on only with what core/clean-start.ts lists. It
// runs as it is loaded, so before any other module of the app reads a switch or a variable, and a start
// that is not the last one does nothing else.
import { app } from "electron";
import { readFileSync } from "node:fs";
import { cleanStart, STARTED_AGAIN, takesArgument, takesVariable } from "../core/clean-start.ts";

/** Linux: the names in the environment that the system gave this process, whatever the framework set since. */
function namesAtStart(): string[] | undefined {
  if (process.platform !== "linux") return undefined;
  return readFileSync("/proc/self/environ", "latin1").split("\0").filter((v) => v !== "").map((v) => v.split("=", 1)[0]!);
}

/** Out of the process itself, so whatever is started from here on is without them too. */
function drop(names: readonly string[]): void {
  for (const name of names) delete process.env[name];
}

function start(): boolean {
  if (!app.isPackaged) return true;
  const clean = cleanStart({ platform: process.platform, args: process.argv.slice(1), names: Object.keys(process.env), namesAtStart: namesAtStart(), unsandboxed: app.commandLine.hasSwitch("no-sandbox") });
  drop(clean.drop);
  if (clean.then === "go") return true;
  if (clean.then === "again") app.relaunch({ args: [...clean.args] });
  else console.error("classbeat player: started with a switch or a variable that it does not take, so it ends.");
  app.exit(clean.then === "again" ? 0 : 1);
  return false;
}

/** False: this process ends, so start nothing. */
export const goesOn = start();

/** Starts the app again once it has ended, as a person starts it: without what the framework set in this process, or the mark. */
export function startAgainLater(): void {
  if (!app.isPackaged) return app.relaunch();
  drop(Object.keys(process.env).filter((name) => !takesVariable(process.platform, name)));
  app.relaunch({ args: process.argv.slice(1).filter((a) => takesArgument(a) && a !== STARTED_AGAIN) });
}
