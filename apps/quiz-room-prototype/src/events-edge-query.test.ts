import { beforeEach, describe, expect, it } from 'vitest';
import {
  cacheRawSnapshot,
  deleteCachedRawSnapshot,
  getCachedRawSnapshot,
  parseEventsListQuery,
  resetRawSnapshotCacheForTests,
} from './events-edge-query';

describe('events-edge-query', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it('validates merchantId/merchantSlug and normalizes pagination bounds', () => {
    expect(
      parseEventsListQuery(
        new URL(
          'https://edge.test/api/quiz/events?merchantSlug=Ogabassey&limit=250&offset=-1'
        )
      )
    ).toEqual({
      stubKey: 'events-snapshot:slug:ogabassey',
      limit: 100,
      offset: 0,
    });

    expect(() =>
      parseEventsListQuery(new URL('https://edge.test/api/quiz/events'))
    ).toThrow(/required/);
    expect(() =>
      parseEventsListQuery(
        new URL('https://edge.test/api/quiz/events?merchantId=bad-uuid')
      )
    ).toThrow(/valid UUID/);
  });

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
});
