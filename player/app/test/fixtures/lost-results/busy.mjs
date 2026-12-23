// Fixture for lost-results.test.ts: a healthy file whose synchronous tests report nothing until the
// file yields.
import { test } from 'node:test';
for (let i = 0; i < 4; i++) {
  test(`busy ${i}`, () => {
    const end = Date.now() + 600;
    while (Date.now() < end);
  });
}
