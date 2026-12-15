import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selfServiceId } from './self-service-id.ts';

test('allocations are stable for retries and separate by owner and enrollment', () => {
  const a = '00000000-0000-4000-8000-000000000001';
  const b = 'abcdabcd-0000-4000-8000-000000000002';
  const id = selfServiceId(a, b);
  assert.equal(id, 'bf0e28d3-93ec-5537-8ee0-218607b60075');
  assert.equal(id, selfServiceId(a, b.toUpperCase()));
  assert.notEqual(id, selfServiceId(a, a));
  assert.notEqual(id, selfServiceId(b, b));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab]/);
});
