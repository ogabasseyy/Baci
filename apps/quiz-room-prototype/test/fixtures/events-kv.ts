import {
  type CoordinatorEdgeInternalDeps,
  handleCoordinatorEdgeInternalRoute,
} from '../../src/coordinator-edge-internal';
import { CoordinatorEventsSnapshotWriter } from '../../src/coordinator-events-snapshot';
import type { EdgeOffloadRouteDeps } from '../../src/edge-offload-routes';
import type { QuizEventsKvNamespace } from '../../src/events-kv-store';
export const TICKET_SECRET = 'test-ticket-secret-32-chars-min!!';
export const COORD_SECRET = 'test-coord-secret-32-chars-min!!!';
export const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_MERCHANT_ID = '99999999-9999-4999-8999-999999999999';
export const EVENT_ID = '11111111-1111-4111-8111-111111111111';

export function createInMemoryKv(options?: { failKeyOnce?: string }) {
  const store = new Map<string, string>();
  let failedOnce = false;
  const kv: QuizEventsKvNamespace & { store: Map<string, string> } = {
    store,
    async get(key, _type) {
      const raw = await Promise.resolve(store.get(key));
      return raw ? JSON.parse(raw) : null;
    },
    put(key, value) {
      if (options?.failKeyOnce === key && !failedOnce) {
        failedOnce = true;
        return Promise.reject(
          new Error(`Simulated partial KV write failure for ${key}`)
        );
      }
      store.set(key, value);
      return Promise.resolve();
    },
  };
  return kv;
}

export function createInMemoryCoordinator(
  kv: QuizEventsKvNamespace,
  deletedCustomerIds: string[] = []
) {
  const writers = new Map<string, CoordinatorEventsSnapshotWriter>();
  const storageByStub = new Map<string, Map<string, unknown>>();
  const stubCalls: Array<{ stubName: string; method: string; path: string }> =
    [];

  const getCoordinatorStub = (stubName: string) => {
    let mem = storageByStub.get(stubName);
    if (!mem) {
      mem = new Map<string, unknown>();
      storageByStub.set(stubName, mem);
    }
    const stubStorage = mem;
    const storage = {
      get: async <T>(key: string) => stubStorage.get(key) as T | undefined,
      put: (key: string, value: unknown) => {
        stubStorage.set(key, value);
        return Promise.resolve();
      },
      delete: async (key: string) => stubStorage.delete(key),
      getAlarm: async () => null,
      setAlarm: async () => undefined,
    };
    let writer = writers.get(stubName);
    if (!writer) {
      writer = new CoordinatorEventsSnapshotWriter(storage, stubName, kv);
      writers.set(stubName, writer);
    }
    const eventsSnapshotWriter = writer;
    return {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        const url = new URL(req.url);
        stubCalls.push({ stubName, method: req.method, path: url.pathname });

        if (
          req.method === 'GET' &&
          url.pathname === '/internal/control-state'
        ) {
          return new Response(JSON.stringify({ deletedCustomerIds }), {
            status: 200,
          });
        }

        const internalRes = await handleCoordinatorEdgeInternalRoute(req, url, {
          engine: {} as CoordinatorEdgeInternalDeps['engine'],
          ensureAlarmForEvent: async () => undefined,
          storage,
          eventsSnapshotWriter,
          readJsonBody: async <T>(r: Request) => (await r.json()) as T,
          jsonResponse: (
            data: unknown,
            status = 200,
            headers?: Record<string, string>
          ) => new Response(JSON.stringify(data), { status, headers }),
        });
        return internalRes ?? new Response('Not found', { status: 404 });
      }) as typeof fetch,
    };
  };

  return { getCoordinatorStub, stubCalls, resetWriters: () => writers.clear() };
}

export function makeDeps(
  kv: QuizEventsKvNamespace,
  getCoordinatorStub: EdgeOffloadRouteDeps['getCoordinatorStub']
): EdgeOffloadRouteDeps {
  return {
    getCoordinatorStub,
    getResultShardStub: () => ({
      fetch: (async () => new Response('ok')) as typeof fetch,
    }),
    readJsonBody: async <T>(r: Request) => (await r.json()) as T,
    jsonResponse: (data, status, headers) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
    coordinatorSecret: COORD_SECRET,
    eventsKv: kv,
    ticketSecret: TICKET_SECRET,
  };
}

export function snapshotBody(revMs: number, title: string) {
  return {
    merchantId: MERCHANT_ID,
    merchantSlug: 'ogabassey',
    sourceUpdatedAtMs: revMs,
    events: [
      {
        id: EVENT_ID,
        title,
        status: 'scheduled',
        startsAt: new Date(Date.now() + 60_000).toISOString(),
        endsAt: new Date(Date.now() + 600_000).toISOString(),
      },
    ],
  };
}
