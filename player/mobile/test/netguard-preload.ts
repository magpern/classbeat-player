// Loaded by `node --import` before every test file of the phone app (package.json): the desktop app's
// network guard for the test process itself. The browsers are guarded where they are started
// (shots/phone-page.ts).
import "../../app/test/unit/netguard-preload.ts";
