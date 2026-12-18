import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyControlState } from '../src/control-state';
import worker from '../src/index';
import type { LiveRankEntry, LiveRankIndexEngine } from '../src/live-rank';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import {
  type RankProjectionNamespace,
  rankModerationKey,
} from '../src/published-rank-projection';
import { PublishedRankPublisher } from '../src/published-rank-publisher';
import { signBearerJwt } from '../src/ticket';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const eventId = 'large-directory';
const merchantId = 'merchant';
const now = 1_800_000_000_000;
const rangeCount = 6500;
const lastIndex = rangeCount - 1;
const secret = 'test-quiz-live-rank-access';

function entry(index: number): LiveRankEntry {
  return {
    attemptId: `attempt-${index}`,
    customerId: `customer-${index}`,
    userId: `player-${index}`,
    merchantId,
    leaderboardUsername: `Synthetic ${index}`,
    score: rangeCount - index,
    elapsedMs: 100,
    submittedAtMs: now - 1000,
    attemptStatus: 'submitted',
  };
}

function orderingKey(index: number) {
  const { score, elapsedMs, submittedAtMs, attemptId } = entry(index);
  return { score, elapsedMs, submittedAtMs, attemptId };
}

function source(): ReturnType<LiveRankIndexEngine['getProjectionSource']> {
  return {
    manifest: {
      eventId,
      merchantId,
      version: 1,
      totalCount: rangeCount,
      updatedAtMs: now,
      ranges: Array.from({ length: rangeCount }, (_, index) => ({
        rangeId: String(index).padStart(5, '0'),
        minKey: orderingKey(index),
        maxKey: orderingKey(index),
        count: 1,
        prefixBeforeCount: index,
        version: 1,
      })),
    },
    locatorVersions: { '99': 1 },
    top100: () =>
      Array.from({ length: 100 }, (_, index) => ({
        rank: index + 1,
        entry: entry(index),
      })),
  };
}

function localReplicas() {
  const immutable = new Map<string, string>();
  const manifests = new Map<string, string>();
  const reads: string[] = [];
  const renewals: string[] = [];
  let stages = 0;
  let maxBodyBytes = 0;
  const namespace = {
    idFromName: (id: string) => id,
    get: (id: string) => ({
      fetch: async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname === '/internal/renew') {
          expect(JSON.parse(String(init?.body))).toEqual({ eventId });
          renewals.push(id);
          return new Response(null, { status: 204 });
        }
        if (url.pathname === '/internal/stage') {
          stages++;
          const { key, version, payload } = JSON.parse(String(init?.body));
          maxBodyBytes = Math.max(maxBodyBytes, Buffer.byteLength(payload));
          if (key === 'manifest') manifests.set(id, payload);
          else immutable.set(JSON.stringify([id, key, version]), payload);
          return new Response(null, { status: 204 });
        }
        if (url.pathname === '/internal/latest') {
          reads.push('manifest');
          const body = manifests.get(id);
          return body
            ? new Response(body)
            : new Response(null, { status: 404 });
        }
        expect(url.pathname).toBe('/internal/part');
        const key = url.searchParams.get('key') ?? '';
        reads.push(key);
        const version = Number(url.searchParams.get('version'));
        const body = immutable.get(JSON.stringify([id, key, version]));
        return body ? new Response(body) : new Response(null, { status: 404 });
      },
    }),
  };
  return {
    namespace,
    manifests,
    reads,
    renewals,
    stages: () => stages,
    maxBodyBytes: () => maxBodyBytes,
  };
}

it('bounds publication and cold Worker lookup across 6500 synthetic rank ranges', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  const storage = new NodeSqliteAdapter(':memory:');
  try {
    const control = {
      ...createEmptyControlState(now),
      sourceControlRequired: true,
      sourceConfirmedAtMs: now,
    };
    const replica = localReplicas();
    const parts = source();
    const publisher = new PublishedRankPublisher(
      storage,
      replica.namespace as unknown as RankProjectionNamespace,
      (id, key, version) => {
        expect(id).toBe(eventId);
        expect(version).toBe(1);
        if (key.startsWith('range:'))
          return JSON.stringify([entry(Number(key.slice(6)))]);
        expect(key).toBe('locator:99');
        return JSON.stringify({
          [entry(lastIndex).customerId]: orderingKey(lastIndex),
        });
      }
    );
    const moderationKey = await rankModerationKey(eventId, control);
    async function drain() {
      for (let tick = 0; tick < 512 && publisher.hasPending(eventId); tick++)
        await publisher.advance(eventId);
      expect(publisher.hasPending(eventId)).toBe(false);
    }
    publisher.prepare(eventId, parts, moderationKey, now);
    await drain();
    expect(replica.manifests.size).toBe(16);
    expect(replica.maxBodyBytes()).toBeLessThan(1024 * 1024);

    const caller = entry(lastIndex);
    const jwt = await signBearerJwt(
      {
        sub: caller.userId,
        merchantId,
        customerId: caller.customerId,
        exp: Math.floor(now / 1000) + 60,
      },
      secret
    );
    const fallback = vi.fn(async () => {
      throw new Error('Unexpected rank-origin call');
    });
    const ns = (fetch: () => Promise<Response>) => ({
      idFromName: (id: string) => id,
      get: () => ({ fetch }),
    });
    const result = await worker.fetch(
      new Request(
        `https://quiz.test/api/quiz/leaderboard/live?eventId=${eventId}`,
        { headers: { Authorization: `Bearer ${jwt}` } }
      ),
      {
        QUIZ_JWT_SECRET: secret,
        EVENT_COORDINATOR: ns(async () => Response.json(control)),
        LIVE_RANK_INDEX: ns(fallback),
        QUIZ_PUBLISHED_RANK_REPLICA: replica.namespace,
        QUIZ_PUBLISHED_RANK_READS_ENABLED: 'true',
      } as never
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      status: 'live',
      participantCount: rangeCount,
      currentPlayer: { rank: rangeCount, isCurrentCustomer: true },
    });
    expect(replica.reads).toEqual([
      'manifest',
      'locator:99',
      expect.stringMatching(/^directory:/),
      'range:06499',
    ]);
    expect(fallback).not.toHaveBeenCalled();

    const stages = replica.stages();
    vi.setSystemTime(now + 12 * 60 * 60 * 1000 + 1);
    publisher.prepare(eventId, parts, moderationKey, Date.now());
    await drain();
    expect(replica.stages()).toBe(stages);
    expect(replica.renewals.length).toBeGreaterThan(0);
    expect(replica.renewals.length).toBeLessThanOrEqual(144);
  } finally {
    storage.close();
  }
}, 30_000);
