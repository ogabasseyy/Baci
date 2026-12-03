import { expect, it, vi } from 'vitest';
import {
  COORD_SECRET,
  createInMemoryCoordinator,
  createInMemoryKv,
  makeDeps,
  snapshotBody,
} from '../test/fixtures/events-kv';
import { CoordinatorEventsSnapshotWriter } from './coordinator-events-snapshot';
import { handleEdgeOffloadRoute } from './edge-offload-routes';
import type { QuizEventsKvNamespace } from './events-kv-store';

it('enables, replaces and disables the mirror on an existing coordinator', async () => {
  const store = new Map<string, unknown>();
  const storage = {
    get: <T>(key: string) => Promise.resolve(store.get(key) as T | undefined),
    put: (key: string, value: unknown) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
  const key = 'events-snapshot:id:m';
  const first = createInMemoryKv();
  const second = createInMemoryKv();
  let binding: QuizEventsKvNamespace | undefined;
  const writer = new CoordinatorEventsSnapshotWriter(
    storage,
    key,
    () => binding
  );
  const snapshot = { merchantId: 'm', events: [], updatedAtMs: Date.now() };
  expect((await writer.publish(snapshot)).mirrored).toBeUndefined();
  binding = first;
  expect((await writer.publish(snapshot)).mirrored).toBe(true);
  binding = second;
  expect((await writer.publish(snapshot)).mirrored).toBe(true);
  binding = undefined;
  expect((await writer.publish(snapshot)).mirrored).toBeUndefined();
  expect(first.store.get(key)).toEqual(JSON.stringify(snapshot));
  expect(second.store.get(key)).toEqual(JSON.stringify(snapshot));
});

it('recognizes the HTTP throttle phrase when the binding prefixes the operation with context', async () => {
  const kv = createInMemoryKv();
  const originalPut = kv.put;
  let calls = 0;
  kv.put = (key, value, options) => {
    calls++;
    if (calls === 1)
      return Promise.reject(
        new Error('KV PUT failed for key: 429 Too Many Requests')
      );
    return originalPut(key, value, options);
  };
  const store = new Map<string, unknown>();
  const writer = new CoordinatorEventsSnapshotWriter(
    {
      get: <T>(key: string) => Promise.resolve(store.get(key) as T | undefined),
      put: (key, value) => {
        store.set(key, value);
        return Promise.resolve();
      },
    },
    'events-snapshot:id:m',
    () => kv
  );
  expect(
    (
      await writer.publish({
        merchantId: 'm',
        events: [],
        updatedAtMs: Date.now(),
      })
    ).mirrored
  ).toBe(true);
  expect(calls).toBe(2);
});

it('completes an admin publish within the ten-second budget when both aliases throttle once', async () => {
  vi.useFakeTimers();
  try {
    const started = Date.now();
    const kv = createInMemoryKv();
    const seen = new Set<string>();
    const put = kv.put;
    kv.put = (key, value, options) => {
      if (seen.has(key)) return put(key, value, options);
      seen.add(key);
      return Promise.reject({ status: 429 });
    };
    const deps = makeDeps(kv, createInMemoryCoordinator(kv).getCoordinatorStub);
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    const result = handleEdgeOffloadRoute(
      new Request(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify(snapshotBody(started, 'Burst')),
      }),
      url,
      deps
    );
    await vi.runAllTimersAsync();
    expect((await result)?.status).toBe(200);
    expect(kv.store.size).toBe(2);
    expect(Date.now() - started).toBe(2100);
  } finally {
    vi.useRealTimers();
  }
});
