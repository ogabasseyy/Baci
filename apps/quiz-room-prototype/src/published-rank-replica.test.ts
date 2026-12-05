import { expect, it, vi } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  PUBLISHED_RANK_LANE_IDLE_MS,
  PUBLISHED_RANK_PAYLOAD_BYTES,
  PUBLISHED_RANK_PRIOR_RETENTION_MS,
  PublishedRankReplicaDO,
} from './published-rank-replica';
import type { SqlValue } from './sqlite-adapter';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(readonly ctx: DurableObjectState) {}
  },
}));

function fixture() {
  let time = 1_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
  const db = new NodeSqliteAdapter();
  let alarm: number | null = null;
  const ctx = {
    storage: {
      sql: {
        exec: (query: string, ...bindings: SqlValue[]) => {
          const result = db.exec(query, ...bindings);
          return { ...result, toArray: () => result.rows };
        },
      },
      transactionSync: db.transactionSync.bind(db),
      getAlarm: () => Promise.resolve(alarm),
      setAlarm: (next: number) => {
        alarm = next;
        return Promise.resolve();
      },
    },
  } as unknown as DurableObjectState;
  let replica = new PublishedRankReplicaDO(ctx, undefined);

  return {
    advance(ms: number) {
      time += ms;
    },
    close() {
      db.close();
      clock.mockRestore();
    },
    async alarm() {
      expect(alarm).toBeLessThanOrEqual(time);
      alarm = null;
      await replica.alarm();
    },
    restart() {
      replica = new PublishedRankReplicaDO(ctx, undefined);
    },
    stage(key: string, version: number, payload: unknown) {
      return replica.fetch(
        new Request('https://replica.internal/internal/stage', {
          method: 'POST',
          body: JSON.stringify({
            eventId: 'event',
            key,
            version,
            payload: JSON.stringify(payload),
          }),
        })
      );
    },
    part(key: string, version: number, eventId = 'event') {
      const query = new URLSearchParams({
        eventId,
        key,
        version: String(version),
      });
      return replica.fetch(
        new Request(`https://replica.internal/internal/part?${query}`)
      );
    },
    renew(eventId: unknown = 'event') {
      return replica.fetch(
        new Request('https://replica.internal/internal/renew', {
          method: 'POST',
          body: JSON.stringify({ eventId }),
        })
      );
    },
    latest() {
      return replica.fetch(
        new Request('https://replica.internal/internal/latest?eventId=event')
      );
    },
  };
}

it('preserves immutable versions and advances the manifest separately from staged parts', async ({
  onTestFinished,
}) => {
  const replica = fixture();
  onTestFinished(replica.close);
  expect((await replica.stage('range:a', 1, { entries: [1] })).status).toBe(
    200
  );
  expect((await replica.latest()).status).toBe(404);
  expect((await replica.stage('manifest', 1, { version: 1 })).status).toBe(200);
  expect((await replica.stage('range:a', 2, { entries: [2] })).status).toBe(
    200
  );

  replica.restart();
  expect(await (await replica.latest()).json()).toEqual({ version: 1 });
  expect(await (await replica.part('range:a', 1)).json()).toEqual({
    entries: [1],
  });
  expect(await (await replica.part('range:a', 2)).json()).toEqual({
    entries: [2],
  });
  expect((await replica.part('range:a', 2, 'another-event')).status).toBe(404);
  expect((await replica.stage('manifest', 2, { version: 2 })).status).toBe(200);
  expect((await replica.stage('manifest', 1, { version: 1 })).status).toBe(200);
  expect((await replica.stage('range:a', 1, { entries: [9] })).status).toBe(
    409
  );
  expect((await replica.stage('manifest', 2, { version: 9 })).status).toBe(409);
  expect(await (await replica.latest()).json()).toEqual({ version: 2 });
});

it('keeps a committed predecessor readable through interrupted staging and purges older versions after their grace period', async ({
  onTestFinished,
}) => {
  const replica = fixture();
  onTestFinished(replica.close);
  await replica.stage('range:a', 1, 'a1');
  await replica.stage('range:b', 1, 'b1');
  await replica.stage('manifest', 1, { rangeVersion: 1 });
  await replica.stage('range:a', 2, 'a2');

  replica.advance(PUBLISHED_RANK_PRIOR_RETENTION_MS + 1);
  replica.restart();
  expect(await (await replica.latest()).json()).toEqual({ rangeVersion: 1 });
  expect(await (await replica.part('range:a', 1)).json()).toBe('a1');
  expect(await (await replica.part('range:a', 2)).json()).toBe('a2');

  await replica.stage('manifest', 2, { rangeVersion: 2 });
  await replica.stage('range:a', 3, 'a3');
  replica.advance(PUBLISHED_RANK_PRIOR_RETENTION_MS - 1);
  expect(await (await replica.part('range:a', 1)).json()).toBe('a1');
  replica.advance(1);
  await replica.alarm();
  expect((await replica.part('range:a', 1)).status).toBe(404);
  expect((await replica.stage('range:a', 1, 'replay')).status).toBe(409);
  expect(await (await replica.part('range:b', 1)).json()).toBe('b1');
  expect(await (await replica.part('range:a', 2)).json()).toBe('a2');
  expect(await (await replica.part('range:a', 3)).json()).toBe('a3');

  replica.advance(
    PUBLISHED_RANK_LANE_IDLE_MS - PUBLISHED_RANK_PRIOR_RETENTION_MS
  );
  await replica.alarm();
  expect((await replica.part('range:b', 1)).status).toBe(404);
});

it('validates stage requests and limits encoded payload bytes', async ({
  onTestFinished,
}) => {
  const replica = fixture();
  onTestFinished(replica.close);
  expect((await replica.stage('', 1, 'data')).status).toBe(400);
  expect((await replica.stage('range:a', 1.1, 'data')).status).toBe(400);
  expect((await replica.stage('range:a', 1, undefined)).status).toBe(400);
  expect((await replica.part('range:a', Number.NaN)).status).toBe(400);
  const multibyte = 'é'.repeat(PUBLISHED_RANK_PAYLOAD_BYTES / 2);
  expect((await replica.stage('range:a', 1, multibyte)).status).toBe(413);
  expect((await replica.part('range:a', 1)).status).toBe(404);
});

it('extends the idle horizon on an exact replay of unchanged bytes', async ({
  onTestFinished,
}) => {
  const replica = fixture();
  onTestFinished(replica.close);
  expect((await replica.stage('range:a', 1, 'a1')).status).toBe(200);
  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  expect((await replica.stage('range:a', 1, 'a1')).status).toBe(200);
  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  await replica.alarm();
  expect(await (await replica.part('range:a', 1)).json()).toBe('a1');
  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  await replica.alarm();
  expect((await replica.part('range:a', 1)).status).toBe(404);
});

it('renews an active lane without reviving expired versions or expired lanes', async ({
  onTestFinished,
}) => {
  const replica = fixture();
  onTestFinished(replica.close);
  expect((await replica.renew('empty')).status).toBe(409);
  expect((await replica.renew(null)).status).toBe(400);
  await replica.stage('range:a', 1, 'a1');
  await replica.stage('range:a', 2, 'a2');
  await replica.stage('range:a', 3, 'a3');

  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  expect((await replica.renew()).status).toBe(200);
  expect((await replica.part('range:a', 1)).status).toBe(404);

  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  await replica.alarm();
  expect(await (await replica.part('range:a', 2)).json()).toBe('a2');
  expect(await (await replica.part('range:a', 3)).json()).toBe('a3');

  replica.advance(PUBLISHED_RANK_LANE_IDLE_MS / 2);
  expect((await replica.renew()).status).toBe(409);
  expect((await replica.part('range:a', 3)).status).toBe(404);
  await replica.alarm();
  expect((await replica.renew()).status).toBe(409);
});
