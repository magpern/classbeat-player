// Fixture for lost-results.test.ts: a test file that leaves a timer running after its tests.
import { test } from 'node:test';
import { setInterval } from 'node:timers';
test('passes', () => {});
setInterval(() => {}, 1000);
