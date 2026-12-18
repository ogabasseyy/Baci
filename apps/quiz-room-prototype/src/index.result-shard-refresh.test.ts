import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import type { SqlValue } from './sqlite-adapter';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      public ctx: unknown,
      public env: unknown
    ) {}
  },
}));

const { ResultShardDO } = await import('./index');

it('pulls the committed archive version and its privacy overlay without an origin refresh', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const coordinatorStorage = new NodeSqliteAdapter(':memory:');
  const shardStorage = new NodeSqliteAdapter(':memory:');
  const eventId = 'archive-event';
  const publicationVersion = 'a'.repeat(64);
  const record = {
    eventId,
    merchantId: 'merchant',
    customerId: 'customer',
    userId: 'user',
    attemptId: 'attempt',
    leaderboardUsername: 'Visible before suppression',
    rank: 1,
    score: 1,
    totalQuestions: 1,
    attemptStatus: 'scored',
    submittedAtMs: now - 100,
    totalTimeSeconds: 1,
    hasAward: false,
    retentionExpiresAtMs: now + 60_000,
  };
  try {
    const coordinator = new EventCoordinatorEngine({
      storage: coordinatorStorage,
      roomClient: { sealRoom: vi.fn() },
    });
    coordinator.setControlState(eventId, {
      ...createEmptyControlState(now, 1),
      publishedEvents: {
        [eventId]: { eventStatus: 'completed', publishedAtMs: now },
      },
    });
    const readCoordinator = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get('eventId')).toBe(eventId);
      return Response.json(coordinator.getControlState(eventId));
    });
    const shard = new ResultShardDO(
      {
        storage: {
          sql: {
            exec: (query: string, ...values: SqlValue[]) => {
              const result = shardStorage.exec(query, ...values);
              return { ...result, toArray: () => result.rows };
            },
          },
          getAlarm: async () => null,
          setAlarm: vi.fn(),
          transactionSync: shardStorage.transactionSync.bind(shardStorage),
        },
      } as never,
      {
        EVENT_COORDINATOR: {
          idFromName: (name: string) => name,
          get: (name: string) => {
            expect(name).toBe(eventId);
            return { fetch: readCoordinator };
          },
        },
      } as never
    );
    const callShard = async (path: string, body: unknown) => {
      const response = await shard.fetch(
        new Request(`https://shard.internal/internal/${path}`, {
          method: 'POST',
          body: JSON.stringify(body),
        })
      );
      const payload = await response.json();
      expect(response.status, JSON.stringify(payload)).toBe(200);
      return payload;
    };
    await callShard('materialize', {
      records: [record],
      publishMetadata: true,
      eventMeta: {
        publicationVersion,
        eventId,
        merchantId: record.merchantId,
        mode: 'live',
        eventStatus: 'completed',
        publishedAtMs: now,
        endsAtMs: now - 100,
        participantCount: 1,
        top100: [{ ...record, status: record.attemptStatus }],
        retentionExpiresAtMs: record.retentionExpiresAtMs,
      },
    });
    const getResult = () =>
      callShard('result', {
        attemptId: record.attemptId,
        callerUserId: record.userId,
      });
    expect(await getResult()).toMatchObject({ availability: 'pending' });

    new CoordinatorPrivacyStore(coordinatorStorage).mergePrivacyState({
      eventId,
      authoritative: null,
      suppressedAttemptIds: [record.attemptId],
      deletedCustomerIds: [],
      updatedAtMs: now,
      publishedAtMs: now,
      publishedStatus: 'completed',
      publicationVersion,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await getResult()).toMatchObject({ availability: 'final', rank: 1 });
    expect(readCoordinator).toHaveBeenCalledTimes(2);
    const leaderboard = await callShard('leaderboard', {
      eventId,
      callerUserId: record.userId,
      callerCustomerId: record.customerId,
      callerMerchantId: record.merchantId,
    });
    expect(leaderboard).toMatchObject({
      status: 'published',
      entries: [
        {
          rank: 1,
          displayName: expect.not.stringMatching(record.leaderboardUsername),
        },
      ],
    });
  } finally {
    coordinatorStorage.close();
    shardStorage.close();
    vi.useRealTimers();
  }
});
