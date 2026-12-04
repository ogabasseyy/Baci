import { afterEach, expect, it, vi } from 'vitest';
import type { QuizLeaderboardApiResponse } from '../src/contracts';
import { createEmptyControlState } from '../src/control-state';
import worker from '../src/index';
import { LiveRankIndexEngine } from '../src/live-rank';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import {
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  rankModerationKey,
} from '../src/published-rank-projection';
import { PublishedRankPublisher } from '../src/published-rank-publisher';
import { signBearerJwt } from '../src/ticket';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

let database: NodeSqliteAdapter | undefined;
afterEach(() => {
  database?.close();
  database = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const now = 1_800_000_000_000;
const merchantId = 'published-merchant';
const secret = 'synthetic-published-rank-secret';

function installLocalCache() {
  const entries = new Map<string, { contents: string; expiresAt: number }>();
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => {
        const candidate = entries.get(key);
        return candidate && candidate.expiresAt > Date.now()
          ? new Response(candidate.contents)
          : undefined;
      },
      put: async (key: string, response: Response) => {
        const maxAge = response.headers
          .get('cache-control')
          ?.match(/max-age=(\d+)/);
        const maxAgeMs = Number(maxAge?.[1] ?? 0) * 1000;
        entries.set(key, {
          contents: await response.text(),
          expiresAt: Date.now() + maxAgeMs,
        });
      },
    }),
  });
}

function submission(eventId: string, index: number) {
  return {
    eventId,
    merchantId,
    customerId: `customer-${String(index).padStart(3, '0')}`,
    userId: `user-${index}`,
    attemptId: `attempt-${index}`,
    leaderboardUsername: `Player ${index}`,
    score: 101 - index,
    elapsedMs: 100,
    submittedAtMs: now - 1000,
    attemptStatus: 'submitted' as const,
  };
}

type Staged = {
  eventId: string;
  key: string;
  version: number;
  payload: string;
};

function localProjectionReplicas(eventId: string) {
  const parts = new Map<string, string>();
  const latest = new Map<string, string>();
  const writes: Staged[] = [];
  const paths: URL[] = [];
  let missingRange = false;
  function stage(id: string, staged: Staged) {
    expect(staged.eventId).toBe(eventId);
    writes.push(staged);
    if (staged.key === 'manifest') latest.set(id, staged.payload);
    else
      parts.set(
        JSON.stringify([id, staged.key, staged.version]),
        staged.payload
      );
    return Response.json({ ok: true });
  }
  const namespace = {
    idFromName: (id: string) => id,
    get: (id: string) => ({
      fetch: async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname === '/internal/stage')
          return stage(id, JSON.parse(String(init?.body)) as Staged);
        paths.push(url);
        expect(url.searchParams.get('eventId')).toBe(eventId);
        if (url.pathname === '/internal/latest') {
          const payload = latest.get(id);
          return payload
            ? new Response(payload)
            : new Response(null, { status: 404 });
        }
        expect(url.pathname).toBe('/internal/part');
        const key = url.searchParams.get('key');
        const version = Number(url.searchParams.get('version'));
        if (missingRange && key?.startsWith('range:'))
          return new Response(null, { status: 404 });
        const payload = parts.get(JSON.stringify([id, key, version]));
        return payload
          ? new Response(payload)
          : new Response(null, { status: 404 });
      },
    }),
  };
  return {
    namespace,
    writes,
    paths,
    dropRange: () => {
      missingRange = true;
    },
    partReads: () =>
      paths.filter((path) => path.pathname === '/internal/part').length,
  };
}

async function setup(eventId: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  installLocalCache();
  const storage = new NodeSqliteAdapter(':memory:');
  database = storage;
  const state = {
    ...createEmptyControlState(now),
    sourceControlRequired: true,
    sourceConfirmedAtMs: now,
  };
  const replica = localProjectionReplicas(eventId);
  const engine = new LiveRankIndexEngine({ storage, projectionEnabled: true });
  const publisher = new PublishedRankPublisher(
    storage,
    replica.namespace as unknown as RankProjectionNamespace
  );
  async function publish() {
    publisher.prepare(
      eventId,
      engine.getProjectionSource(eventId),
      await rankModerationKey(eventId, state),
      Date.now()
    );
    for (let tick = 0; tick < 8 && publisher.hasPending(eventId); tick++) {
      const previous = replica.writes.length;
      await publisher.advance(eventId);
      expect(replica.writes.length - previous).toBeLessThanOrEqual(32);
    }
    expect(publisher.hasPending(eventId)).toBe(false);
  }
  engine.recordSubmissionsBatch(
    Array.from({ length: 101 }, (_, index) => submission(eventId, index)),
    now
  );
  await publish();

  const legacyRank = vi.fn(async () => {
    throw new Error('Unexpected legacy live-rank read');
  });
  function readNamespace(fetch: () => Promise<Response>) {
    return { idFromName: (id: string) => id, get: () => ({ fetch }) };
  }
  const env = {
    QUIZ_JWT_SECRET: secret,
    EVENT_COORDINATOR: readNamespace(async () => Response.json(state)),
    LIVE_RANK_INDEX: readNamespace(legacyRank),
    QUIZ_PUBLISHED_RANK_REPLICA: replica.namespace,
  };
  async function read(index: number) {
    const entry = submission(eventId, index);
    const token = await signBearerJwt(
      {
        sub: entry.userId,
        merchantId: entry.merchantId,
        customerId: entry.customerId,
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      secret
    );
    return worker.fetch(
      new Request(
        `https://quiz.test/api/quiz/leaderboard/live?eventId=${eventId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      ),
      env as never
    );
  }
  return {
    engine,
    eventId,
    publish,
    read,
    replica,
    legacyRank,
    readStatus: () =>
      worker.fetch(
        new Request(`https://quiz.test/api/quiz/events/${eventId}/status`),
        env as never
      ),
    updatePrivacy: (update: Partial<typeof state>) => {
      Object.assign(state, {
        updatedAtMs: Date.now(),
        sourceConfirmedAtMs: Date.now(),
        ...update,
      });
    },
  };
}

it('serves cold and warm per-player standings exclusively from published shards', async () => {
  const { read, replica, legacyRank } = await setup('published-cold-warm');
  const cold = await read(100);
  expect(cold.headers.get('cache-control')).toContain('no-store');
  const coldBoard = (await cold.json()) as QuizLeaderboardApiResponse;
  expect(coldBoard.entries.filter((row) => row.isCurrentCustomer)).toEqual([]);
  expect(coldBoard.currentPlayer).toMatchObject({
    displayName: 'Player 100',
    rank: 101,
    isCurrentCustomer: true,
  });
  expect(replica.partReads()).toBe(2);

  expect(await (await read(100)).json()).toEqual(coldBoard);
  expect(replica.partReads()).toBe(2);
  const warm = await read(0);
  const warmBoard = (await warm.json()) as QuizLeaderboardApiResponse;
  expect(
    warmBoard.entries.filter((row) => row.isCurrentCustomer)
  ).toMatchObject([{ rank: 1, isCurrentCustomer: true }]);
  expect(warmBoard.currentPlayer).toBeNull();
  expect(legacyRank).not.toHaveBeenCalled();
});

it('refuses a partially available publication without falling back to the rank origin', async () => {
  const { read, replica, legacyRank } = await setup('published-partial');
  replica.dropRange();
  expect((await read(100)).status).toBe(503);
  expect(legacyRank).not.toHaveBeenCalled();
});

it('checks refreshed revocation and stale privacy before serving warm standings', async () => {
  const eventId = 'published-privacy';
  const { read, replica, legacyRank, updatePrivacy } = await setup(eventId);
  expect((await read(100)).status).toBe(200);
  const previousReads = replica.paths.length;
  vi.setSystemTime(now + 10_000);
  updatePrivacy({ deletedCustomerIds: [submission(eventId, 100).customerId] });
  expect((await read(100)).status).toBe(403);
  vi.setSystemTime(now + 71_000);
  expect((await read(0)).status).toBe(503);
  expect(replica.paths).toHaveLength(previousReads);
  expect(legacyRank).not.toHaveBeenCalled();
});

it('stops provisional rank reads at the committed archive marker', async () => {
  const { eventId, read, readStatus, replica, legacyRank, updatePrivacy } =
    await setup('published-archive-cutoff');
  expect(await (await read(100)).json()).toMatchObject({
    status: 'live',
    currentPlayer: { rank: 101 },
  });

  vi.setSystemTime(now + 4_000);
  const completed = {
    eventStatus: 'completed' as const,
    publishedAtMs: Date.now(),
  };
  updatePrivacy({ publishedEvents: { [eventId]: completed } });
  expect(await (await read(100)).json()).toMatchObject({ status: 'live' });

  vi.setSystemTime(now + 8_000);
  updatePrivacy({
    publishedEvents: {
      [eventId]: { ...completed, publicationVersion: 'a'.repeat(64) },
    },
  });
  const readsBeforeArchive = replica.paths.length;
  expect(await (await readStatus()).json()).toMatchObject({
    status: 'completed',
  });
  expect(await (await read(100)).json()).toEqual({
    status: 'unavailable',
    entries: [],
    currentPlayer: null,
    participantCount: 0,
  });
  expect(replica.paths).toHaveLength(readsBeforeArchive);
  expect(legacyRank).not.toHaveBeenCalled();
});

it('stages only changed rank cells and fixed manifest lanes after the initial generation', async () => {
  const { engine, eventId, publish, replica } = await setup(
    'published-write-budget'
  );
  const initialParts = replica.writes.filter(({ key }) => key !== 'manifest');
  expect(initialParts.length).toBeGreaterThan(32);
  expect(replica.writes.at(initialParts.length)?.key).toBe('manifest');
  replica.writes.length = 0;

  engine.recordSubmissionsBatch(
    [
      {
        ...submission(eventId, 100),
        elapsedMs: 90,
        attemptId: 'replacement',
      },
    ],
    now + 1
  );
  await publish();
  const partWrites = replica.writes
    .filter(({ key }) => key !== 'manifest')
    .map(({ key }) => key);
  expect(partWrites).toHaveLength(2);
  expect(partWrites).toEqual(
    expect.arrayContaining(['locator:00', expect.stringMatching(/^range:/)])
  );
  expect(replica.writes.filter(({ key }) => key === 'manifest')).toHaveLength(
    RANK_MANIFEST_LANES
  );

  replica.writes.length = 0;
  await publish();
  expect(replica.writes).toEqual([]);
});
