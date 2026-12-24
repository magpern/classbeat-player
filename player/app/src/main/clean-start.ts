// The first module that main.ts loads: a package goes on only with what core/clean-start.ts lists. It
// runs as it is loaded, so before any other module of the app reads a switch or a variable.
import { app } from "electron";
import { cleanStart } from "../core/clean-start.ts";

function start(): boolean {
  if (!app.isPackaged) return true;
  const clean = cleanStart({ platform: process.platform, args: process.argv.slice(1), names: Object.keys(process.env), unsandboxed: app.commandLine.hasSwitch("no-sandbox") });
  // Out of the process itself, so the one started in its place and every helper is without them too.
  for (const name of clean.drop) delete process.env[name];
  if (clean.then === "go") return true;
  if (clean.then === "again") app.relaunch({ args: [...clean.args] });
  else console.error("classbeat player: started with a switch or a variable that it does not take, so it ends.");
  app.exit(clean.then === "again" ? 0 : 1);
  return false;
}

/** False: this process ends, so start nothing. */
export const goesOn = start();
