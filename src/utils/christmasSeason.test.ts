import test from 'node:test';
import assert from 'node:assert/strict';
import { isChristmasSeason } from './christmasSeason';

test('Christmas decorations follow December in Chile, including month boundaries', () => {
  assert.equal(isChristmasSeason(new Date('2026-12-01T02:59:59Z')), false);
  assert.equal(isChristmasSeason(new Date('2026-12-01T03:00:00Z')), true);
  assert.equal(isChristmasSeason(new Date('2027-01-01T02:59:59Z')), true);
  assert.equal(isChristmasSeason(new Date('2027-01-01T03:00:00Z')), false);
});
