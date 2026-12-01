import { describe, expect, it, vi } from 'vitest';
import { EventCoordinatorEngine } from './coordinator';
import {
  type CoordinatorEdgeStorageLike,
  handleCoordinatorEdgeInternalRoute,
} from './coordinator-edge-internal';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

function createMemoryDoStorage(): CoordinatorEdgeStorageLike & {
  alarm: number | null;
} {
  const kv = new Map<string, unknown>();
  const store = {
    alarm: null as number | null,
    async get<T>(key: string) {
      return kv.get(key) as T | undefined;
    },
    async put(key: string, value: unknown) {
      kv.set(key, value);
    },
    async delete(key: string) {
      return kv.delete(key);
    },
    async getAlarm() {
      return store.alarm;
    },
    async setAlarm(t: number) {
      store.alarm = t;
    },
  };
  return store;
}

describe('handleCoordinatorEdgeInternalRoute', () => {
  it('enforces compare-and-set on /internal/sync-cursor and monotonic sourceUpdatedAtMs on /internal/events-snapshot', async () => {
    const sqlite = new NodeSqliteAdapter(':memory:');
    const engine = new EventCoordinatorEngine({
      storage: sqlite,
      roomClient: { sealRoom: vi.fn() },
    });
    const storage = createMemoryDoStorage();
    const deps = {
      storage,
      engine,
      ensureAlarmForEvent: vi.fn(async () => undefined),
      readJsonBody: async <T>(req: Request) => (await req.json()) as T,
      jsonResponse: (data: unknown, status = 200, headers = {}) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json', ...headers },
        }),
    };

    const set1 = await handleCoordinatorEdgeInternalRoute(
      new Request('https://coord.internal/internal/sync-cursor', {
        method: 'POST',
        body: JSON.stringify({ cursor: 'c1', expectedCursor: null }),
      }),
      new URL('https://coord.internal/internal/sync-cursor'),
      deps
    );
    expect(await set1?.json()).toMatchObject({ applied: true, cursor: 'c1' });

    const staleSet = await handleCoordinatorEdgeInternalRoute(
      new Request('https://coord.internal/internal/sync-cursor', {
        method: 'POST',
        body: JSON.stringify({ cursor: 'c0', expectedCursor: null }),
      }),
      new URL('https://coord.internal/internal/sync-cursor'),
      deps
    );
    expect(await staleSet?.json()).toMatchObject({
      applied: false,
      cursor: 'c1',
    });

    const snapNew = await handleCoordinatorEdgeInternalRoute(
      new Request('https://coord.internal/internal/events-snapshot', {
        method: 'POST',
        body: JSON.stringify({
          merchantId: 'm-1',
          sourceUpdatedAtMs: 5_000,
          events: [],
        }),
      }),
      new URL('https://coord.internal/internal/events-snapshot'),
      deps
    );
    expect(await snapNew?.json()).toMatchObject({ applied: true });

    const snapOld = await handleCoordinatorEdgeInternalRoute(
      new Request('https://coord.internal/internal/events-snapshot', {
        method: 'POST',
        body: JSON.stringify({
          merchantId: 'm-1',
          sourceUpdatedAtMs: 4_000,
          events: [],
        }),
      }),
      new URL('https://coord.internal/internal/events-snapshot'),
      deps
    );
    expect(await snapOld?.json()).toMatchObject({ applied: false });
    sqlite.close();
  });
});
