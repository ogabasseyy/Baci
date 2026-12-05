import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import {
  locatorGroup,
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

it('bypasses an older cached manifest after moderation and leaves misses uncached', async () => {
  const eventId = 'event';
  const control = createEmptyControlState(Date.now());
  const revised = { ...control, blockedAttemptIds: ['blocked'] };
  let moderationKey = await rankModerationKey(eventId, control);
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json({
        generation: 1,
        moderationKey,
        merchantId: 'merchant',
        participantCount: 0,
        locatorVersions: {},
        top100: [],
      })
    )
  );
  const cache = new Map<string, unknown>();
  const options = {
    eventId,
    merchantId: 'merchant',
    customerId: 'requester',
    userId: 'user',
    control,
    namespace: {
      idFromName: (id: string) => id,
      get: () => ({ fetch }),
    } as unknown as RankProjectionNamespace,
    cached: async <T>(key: string, fill: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, await fill());
      return cache.get(key) as T;
    },
  };
  await readPublishedRank(options);
  await expect(
    readPublishedRank({ ...options, control: revised })
  ).rejects.toMatchObject({
    code: 'QUIZ_RANK_PROJECTION_PENDING',
  });
  expect(fetch).toHaveBeenCalledTimes(2);

  moderationKey = await rankModerationKey(eventId, revised);
  await expect(
    readPublishedRank({ ...options, control: revised })
  ).resolves.toMatchObject({
    status: 'live',
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  fetch.mockResolvedValueOnce(
    new Response('replica request rejected', { status: 400 })
  );
  await expect(
    readPublishedRank({ ...options, cached: (_, fill) => fill() })
  ).rejects.toThrow('Published rank replica rejected its internal query');
});

it.each([
  ['unknown', 'merchant', 503],
  ['merchant', 'other-merchant', 403],
])('denies rank reads for a mismatched manifest or locator owner (%s, %s)', async (manifestMerchant, entryMerchant, status) => {
  const eventId = 'event';
  const customerId = 'caller';
  const control = createEmptyControlState(Date.now());
  const locator = {
    attemptId: 'a',
    score: 1,
    elapsedMs: 100,
    submittedAtMs: 10,
  };
  const entry = { ...locator, customerId, merchantId: entryMerchant };
  const moderationKey = await rankModerationKey(eventId, control);
  const fetch = vi.fn(async (url: string) => {
    const key = new URL(url).searchParams.get('key');
    if (key === 'range:only') return Response.json([entry]);
    if (key?.startsWith('locator:'))
      return Response.json({ [customerId]: locator });
    return Response.json({
      generation: 1,
      moderationKey,
      merchantId: manifestMerchant,
      participantCount: manifestMerchant === 'unknown' ? 0 : 1,
      locatorVersions: { [locatorGroup(customerId)]: 1 },
      ranges: [
        {
          rangeId: 'only',
          version: 1,
          prefixBeforeCount: 0,
          first: locator,
          last: locator,
        },
      ],
      top100: [],
    });
  });
  await expect(
    readPublishedRank({
      eventId,
      customerId,
      merchantId: 'merchant',
      userId: 'user',
      control,
      cached: (_, fill) => fill(),
      namespace: {
        idFromName: (id: string) => id,
        get: () => ({ fetch }),
      } as unknown as RankProjectionNamespace,
    })
  ).rejects.toMatchObject({ status });
});
