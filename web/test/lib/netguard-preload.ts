// Loaded by `node --import` before every web test file (package.json, ci.sh): the desktop app's network
// guard for the test process itself. The browsers are guarded where they are started (browser.ts).
import "../../../player/app/test/unit/netguard-preload.ts";
