// Fixture for lost-results.test.ts: tests that a filtered run may leave out altogether.
import { describe, it, test } from 'node:test';
test('alpha', () => {});
describe('suite', () => {
  it('beta', () => {});
});
