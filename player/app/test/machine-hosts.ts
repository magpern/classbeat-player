// The addresses that are the machine itself, for both sides of the suites' network guard: what a test
// browser resolves (offline-browser.ts) and what a Node test process may ask (unit/netguard.ts).
// Each is one exact name, as a browser writes it: a pattern such as `127.*` would also match a name
// somewhere else (127.example.com), so the rest of 127.0.0.0/8 counts as outside.
// The last is ::ffff:127.0.0.1.
export const MACHINE_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1", "::ffff:7f00:1"];
