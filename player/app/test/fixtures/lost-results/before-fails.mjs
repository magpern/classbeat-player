// Fixture for lost-results.test.ts: a suite whose before() hook throws.
import { before, describe, it } from 'node:test';
describe('suite', () => {
  before(() => {
    throw new Error('the hook failed');
  });
  it('one', () => {});
  it('two', () => {});
});
