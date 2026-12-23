// Fixture for lost-results.test.ts: a file whose one suite is skipped on purpose.
import { describe, it } from 'node:test';
describe('not on this system', { skip: true }, () => {
  it('never runs', () => {});
});
