import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import {
  type RankProjectionNamespace,
  rankModerationKey,
} from './published-rank-projection';
import { readPublishedRank } from './read-published-rank';

it('masks names on a new privacy revision even while the immutable manifest is warm', async () => {
  const eventId = 'event';
  const now = Date.now();
  const control = createEmptyControlState(now);
  const fetch = vi.fn(async () =>
    Response.json({
      generation: 1,
      rankVersion: 1,
      moderationKey: await rankModerationKey(eventId, control),
      merchantId: 'merchant',
      participantCount: 1,
      ranges: [],
      locatorVersions: {},
      top100: [
        {
          rank: 1,
          entry: {
            customerId: 'other-customer',
            merchantId: 'merchant',
            attemptId: 'suppressable',
            leaderboardUsername: 'Private name',
            score: 1,
            elapsedMs: 2,
            submittedAtMs: now,
            attemptStatus: 'submitted',
          },
        },
      ],
    })
  );
  const namespace = {
    idFromName: (id: string) => id,
    get: () => ({ fetch }),
  } as unknown as RankProjectionNamespace;
  const cache = new Map<string, unknown>();
  const input = {
    eventId,
    merchantId: 'merchant',
    customerId: 'caller',
    userId: 'user',
    control,
    cached: async <T>(key: string, fill: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, await fill());
      return cache.get(key) as T;
    },
    namespace,
  };
  const visible = await readPublishedRank(input);
  expect(visible.entries[0]?.displayName).toBe('Private name');
  const masked = await readPublishedRank({
    ...input,
    control: {
      ...control,
      privacyRevision: 1,
      suppressedAttemptIds: ['suppressable'],
    },
  });
  expect(masked.entries[0]?.displayName).toMatch(/^Player-/);
  expect(JSON.stringify(masked)).not.toContain('other-customer');
  expect(fetch).toHaveBeenCalledTimes(1);
});
