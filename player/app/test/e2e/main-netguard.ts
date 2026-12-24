// Required (`-r`, launch.ts) by the application's own main process in the e2e tests, before the app's
// code: the Node side of the app is the one way out its Chromium switches do not close
// (hardening.ts, keepFrameworkOffline). The unit tests' guard refuses before anything is sent; each
// refusal is written down for closeApp to fail the test with.
import { appendFileSync } from "node:fs";
import { installNetGuard } from "../unit/netguard.ts";

const file = process.env.CLASSBEAT_TEST_REFUSED;
if (file !== undefined) installNetGuard((what) => appendFileSync(file, `${what}\n`));
