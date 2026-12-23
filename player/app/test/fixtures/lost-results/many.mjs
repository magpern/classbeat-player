// Fixture for lost-results.test.ts: 80 tests that all pass, to be killed early by --test-force-exit.
import { test } from 'node:test';
for (let i = 0; i < 80; i++) test(`t${i}`, () => {});
