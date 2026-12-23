// Fixture for lost-results.test.ts: a test file that leaves a timer running after its tests. The
// timer ends by itself after 5 s, so the stuck process this leaves behind does not outlive the test.
import { test } from 'node:test';
import { setTimeout } from 'node:timers';
test('passes', () => {});
setTimeout(() => {}, 5000);
