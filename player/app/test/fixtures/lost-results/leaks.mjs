// Fixture for lost-results.test.ts: a test file that leaves a timer running after its tests. The
// timer ends by itself after 4 s, so the run that waits for it ends too.
import { test } from 'node:test';
import { setTimeout } from 'node:timers';
test('passes', () => {});
setTimeout(() => {}, 4000);
