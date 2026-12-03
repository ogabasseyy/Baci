import { expect, it } from 'vitest';
import { createInMemoryKv } from '../test/fixtures/events-kv';
import { CoordinatorEventsSnapshotWriter } from './coordinator-events-snapshot';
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
