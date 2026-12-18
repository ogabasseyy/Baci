import { expect, it } from 'vitest';
import {
  cacheRawSnapshot,
  deleteCachedRawSnapshot,
  getCachedRawSnapshot,
} from './load-schedule';

it('caches fresh raw snapshots for 2s and supports invalidation', () => {
  const nowMs = 1_760_000_000_000;
  const snapshot = {
    merchantId: 'm-1',
    events: [{ id: 'e-1', status: 'active' }],
    updatedAtMs: nowMs,
  };
  cacheRawSnapshot('k1', snapshot, nowMs);
  expect(getCachedRawSnapshot('k1', nowMs + 1_000)).toEqual(snapshot);
  expect(getCachedRawSnapshot('k1', nowMs + 2_500)).toBeUndefined();

  cacheRawSnapshot('k1', snapshot, nowMs);
  deleteCachedRawSnapshot('k1');
  expect(getCachedRawSnapshot('k1', nowMs + 100)).toBeUndefined();
});
