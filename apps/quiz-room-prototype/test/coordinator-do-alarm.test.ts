import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  QuizControlStateSnapshot,
  QuizRoomSealManifest,
} from '../src/contracts';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import type { SqlValue } from '../src/sqlite-adapter';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    protected readonly ctx: unknown;
    protected readonly env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const { EventCoordinatorDO } = await import('../src/index');

function wrapCoordinatorStorage(ad: NodeSqliteAdapter) {
  const metadata = new Map<string, unknown>();
  const setAlarmSpy = vi.fn((ms: number | Date) => {
    ad.setAlarm(typeof ms === 'number' ? ms : ms.getTime());
    return Promise.resolve();
  });
  return {
    storage: {
      get: async (key: string) => metadata.get(key),
      put: async (key: string, value: unknown) => {
        metadata.set(key, value);
      },
      sql: {
        exec: (sql: string, ...bindings: SqlValue[]) => {
          const res = ad.exec(sql, ...bindings);
          return {
            toArray: () => res.rows,
            rowsRead: res.rowsRead,
            rowsWritten: res.rowsWritten,
          };
        },
      },
      transactionSync: <T>(fn: () => T) => ad.transactionSync(fn),
      getAlarm: () => Promise.resolve(ad.getAlarm()),
      setAlarm: setAlarmSpy,
      deleteAlarm: () => {
        ad.deleteAlarm();
        return Promise.resolve();
      },
      deleteAll: () => {
        ad.deleteAll();
        return Promise.resolve();
      },
    },
    setAlarmSpy,
  };
}

describe('EventCoordinatorDO alarm wiring', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('arms alarm on freeze, refreshes on alarm(), auto-seals after endsAtMs, and self-heals stale GET', async () => {
    vi.useFakeTimers();
    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 90_000;
    vi.setSystemTime(t0);

    const adapter = new NodeSqliteAdapter(':memory:');
    const { storage, setAlarmSpy } = wrapCoordinatorStorage(adapter);
    const sealedRequests: Array<{ roomId: string; mode: string }> = [];

    const env = {
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: (roomId: string) => ({
          fetch: async (_input: string, init?: RequestInit) => {
            const payload = JSON.parse(String(init?.body)) as {
              eventId: string;
              persistedCloseAtMs: number;
              mode: 'persisted_close' | 'scheduled_ends_at' | 'cancelled';
            };
            sealedRequests.push({ roomId, mode: payload.mode });
            const manifest: QuizRoomSealManifest = {
              eventId: payload.eventId,
              roomId,
              persistedCloseAtMs: payload.persistedCloseAtMs,
              sealMode: payload.mode,
              eventStatus: 'completed',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'a'.repeat(64),
            };
            return new Response(JSON.stringify(manifest), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        }),
      },
    };

    const coordDo = new EventCoordinatorDO(
      {
        id: { name: 'evt-do-1', toString: () => 'c'.repeat(64) },
        storage,
      } as never,
      env as never
    );

    // 1. POST /internal/freeze arms alarm at t0 + 30s
    const freezeRes = await coordDo.fetch(
      new Request('https://coord.internal/internal/freeze', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt-do-1',
          endsAtMs,
          expectedRoomIds: ['evt-do-1:room-0000'],
        }),
      })
    );
    expect(freezeRes.status).toBe(200);
    expect(adapter.getAlarm()).toBe(t0 + 30_000);

    // 2. Simulate alarm firing at t0 + 30s (Cloudflare clears alarm while running)
    vi.setSystemTime(t0 + 30_000);
    adapter.deleteAlarm();
    await coordDo.alarm();
    expect(adapter.getAlarm()).toBe(t0 + 60_000);

    // 3. Advance past endsAtMs and trigger alarm() -> auto-seals and stops scheduling
    vi.setSystemTime(endsAtMs + 2_000);
    adapter.deleteAlarm();
    await coordDo.alarm();

    expect(sealedRequests).toEqual([
      { roomId: 'evt-do-1:room-0000', mode: 'scheduled_ends_at' },
    ]);
    // Sealed: no further alarm scheduled
    expect(adapter.getAlarm()).toBeNull();
    expect(setAlarmSpy).toHaveBeenCalledTimes(2);
    adapter.close();
  });

  it('self-heals stale active control state on GET and reschedules +15s when alarm() throws', async () => {
    vi.useFakeTimers();
    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 600_000;
    vi.setSystemTime(t0);

    const adapter = new NodeSqliteAdapter(':memory:');
    const { storage } = wrapCoordinatorStorage(adapter);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const coordDo = new EventCoordinatorDO(
      {
        id: { name: 'evt-do-2', toString: () => 'd'.repeat(64) },
        storage,
      } as never,
      {} as never
    );

    await coordDo.fetch(
      new Request('https://coord.internal/internal/freeze', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt-do-2',
          endsAtMs,
          expectedRoomIds: ['evt-do-2:room-0000'],
        }),
      })
    );

    // Simulate migrated coordinator with missing alarm and stale snapshot (>60s elapsed)
    adapter.deleteAlarm();
    vi.setSystemTime(t0 + 75_000);
    const csRes = await coordDo.fetch(
      new Request(
        'https://coord.internal/internal/control-state?eventId=evt-do-2'
      )
    );
    expect(csRes.status).toBe(200);
    const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
    expect(snapshot.updatedAtMs).toBe(t0 + 75_000);
    expect(adapter.getAlarm()).toBe(t0 + 105_000);

    // Simulate top-level alarm failure -> catch-all logs and schedules +15s fallback retry
    adapter.deleteAlarm();
    vi.spyOn(adapter, 'exec').mockImplementationOnce(() => {
      throw new Error('simulated sqlite failure');
    });
    await coordDo.alarm();
    expect(errorSpy).toHaveBeenCalledWith(
      '[EventCoordinatorDO] alarm tick failed',
      expect.objectContaining({ error: 'simulated sqlite failure' })
    );
    expect(adapter.getAlarm()).toBe(t0 + 75_000 + 15_000);

    errorSpy.mockRestore();
    adapter.close();
  });

  it('does not clobber exponential backoff when room seal calls GET /internal/control-state during alarm()', async () => {
    vi.useFakeTimers();
    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 60_000;
    vi.setSystemTime(t0);

    const adapter = new NodeSqliteAdapter(':memory:');
    const { storage } = wrapCoordinatorStorage(adapter);

    let coordDo: InstanceType<typeof EventCoordinatorDO>;
    const env = {
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: () => ({
          fetch: async () => {
            // Simulate QuizRoomDO /internal/seal calling back into GET /internal/control-state
            await coordDo.fetch(
              new Request(
                'https://coord.internal/internal/control-state?eventId=evt-do-backoff'
              )
            );
            // Then fail the seal so coordinator should back off 15s (NOT 1s!)
            return new Response(
              JSON.stringify({ error: 'downstream outage' }),
              { status: 502 }
            );
          },
        }),
      },
    };

    coordDo = new EventCoordinatorDO(
      {
        id: { name: 'evt-do-backoff', toString: () => 'e'.repeat(64) },
        storage,
      } as never,
      env as never
    );

    await coordDo.fetch(
      new Request('https://coord.internal/internal/freeze', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt-do-backoff',
          endsAtMs,
          expectedRoomIds: ['evt-do-backoff:room-0000'],
        }),
      })
    );

    vi.setSystemTime(endsAtMs + 2_000);
    adapter.deleteAlarm();
    await coordDo.alarm();

    // Must schedule 15s backoff, NOT a 1s alarm from the seal-time control-state callback
    expect(adapter.getAlarm()).toBe(endsAtMs + 2_000 + 15_000);

    // A subsequent GET after alarm() finishes must also preserve the 15s backoff (not reset to +1s)
    await coordDo.fetch(
      new Request(
        'https://coord.internal/internal/control-state?eventId=evt-do-backoff'
      )
    );
    expect(adapter.getAlarm()).toBe(endsAtMs + 2_000 + 15_000);

    // A manual /internal/sweep whose room seal calls back into GET must also preserve 15s backoff
    adapter.deleteAlarm();
    await coordDo.fetch(
      new Request('https://coord.internal/internal/sweep', {
        method: 'POST',
        body: JSON.stringify({ eventId: 'evt-do-backoff' }),
      })
    );
    expect(adapter.getAlarm()).toBe(endsAtMs + 2_000 + 15_000);
    adapter.close();
  });
});
