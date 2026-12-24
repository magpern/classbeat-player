// The environment that every program the app starts is given: the system's own variables and none of the
// app's (core/clean-start.ts). The readers take it from here and never read the environment themselves.
import { helperEnvironment } from "../core/clean-start.ts";

/** The options to start a helper with, its environment added. */
export const forHelper = <T extends object>(options: T): T & { readonly env: Record<string, string> } => ({ ...options, env: helperEnvironment(process.platform, process.env) });
