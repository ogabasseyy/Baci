import { expect, it, vi } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { quizPublicLeaderboardAlias } from './crypto';
import { readManifestLeaderboard } from './manifest-leaderboard-reader';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { ResultShardEngine } from './result-shard';

const reader = {
  eventId: 'a8400000-0000-4000-8000-000000000001',
  userId: 'a8400000-0000-4000-8000-000000000002',
  customerId: 'a8400000-0000-4000-8000-000000000003',
  merchantId: 'a8400000-0000-4000-8000-000000000004',
};
const secret = 'coordinator-secret';

function request(body: object, authorization?: string) {
  return new Request('https://edge.test/api/quiz/admin/manifest-leaderboard', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : undefined,
    body: JSON.stringify(body),
  });
}

it('passes the authenticated reader to their deterministic leaderboard shard', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ status: 'published' }));
  const shard = vi.fn(() => ({ fetch }));

  await readManifestLeaderboard(
    request(reader, `Bearer ${secret}`),
    secret,
    1,
    shard
  );

  expect(shard).toHaveBeenCalledWith(`${reader.eventId}:shard:0`);
  expect(fetch).toHaveBeenCalledWith(
    'https://shard.internal/internal/leaderboard',
    {
      method: 'POST',
      body: JSON.stringify({
        eventId: reader.eventId,
        callerUserId: reader.userId,
        callerCustomerId: reader.customerId,
        callerMerchantId: reader.merchantId,
      }),
    }
  );
});

it('refuses unsigned or malformed requests before contacting a shard', async () => {
  const shard = vi.fn();

  await expect(
    readManifestLeaderboard(request(reader), secret, 1, shard)
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    readManifestLeaderboard(request(reader, 'Bearer invalid'), secret, 1, shard)
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    readManifestLeaderboard(
      request({ ...reader, customerId: 'caller input' }, `Bearer ${secret}`),
      secret,
      1,
      shard
    )
  ).rejects.toMatchObject({ status: 400 });
  expect(shard).not.toHaveBeenCalled();
});

it('keeps staged metadata hidden from the origin reader until the coordinator version matches', async ({
  onTestFinished,
}) => {
  const now = Date.now();
  const store = new NodeSqliteAdapter();
  onTestFinished(() => store.close());
  const control = new QuizControlStateStore(createEmptyControlState(now));
  const resultShard = new ResultShardEngine({
    storage: store,
    controlState: control,
    shardIndex: 0,
  });
  const publicationVersion = 'b'.repeat(64);
  const attemptId = 'private-attempt-id';
  resultShard.materializeResultsBatch(
    {
      eventId: reader.eventId,
      merchantId: reader.merchantId,
      mode: 'live',
      eventStatus: 'completed',
      publishedAtMs: now,
      endsAtMs: now,
      participantCount: 1,
      top100: [
        {
          attemptId,
          customerId: reader.customerId,
          userId: reader.userId,
          leaderboardUsername: 'Original name',
          rank: 1,
          score: 1,
          status: 'scored',
          submittedAtMs: now,
          totalTimeSeconds: 1,
        },
      ],
      retentionExpiresAtMs: now + 60_000,
      publicationVersion,
    },
    []
  );
  const read = async () => {
    const response = await readManifestLeaderboard(
      request(reader, `Bearer ${secret}`),
      secret,
      1,
      () => ({
        fetch: async (url, init) => {
          expect(url).toBe('https://shard.internal/internal/leaderboard');
          return Response.json(
            await resultShard.getPublishedLeaderboard(
              JSON.parse(String(init.body))
            )
          );
        },
      })
    );
    return response.json();
  };
  const publish = (version: number, marker?: string) =>
    control.applySnapshot({
      ...createEmptyControlState(now, version),
      suppressedAttemptIds: [attemptId],
      publishedEvents: {
        [reader.eventId]: {
          eventStatus: 'completed',
          publishedAtMs: now,
          publicationVersion: marker,
        },
      },
    });

  expect(await read()).toMatchObject({ status: 'live_hidden' });
  publish(2);
  expect(await read()).toMatchObject({ status: 'live_hidden' });
  publish(3, 'a'.repeat(64));
  expect(await read()).toMatchObject({ status: 'live_hidden' });
  publish(4, publicationVersion);
  expect(await read()).toEqual({
    status: 'published',
    participantCount: 1,
    currentPlayer: null,
    entries: [
      {
        displayName: await quizPublicLeaderboardAlias(
          reader.eventId,
          reader.customerId
        ),
        isCurrentCustomer: true,
        rank: 1,
        score: 1,
        status: 'scored',
        submittedAt: new Date(now).toISOString(),
        totalTimeSeconds: 1,
      },
    ],
  });
});
