import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { recoverManifestActiveAttempt } from './manifest-active-attempt';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('recovers committed cancellation using metadata even when no attempt results were published', () => {
  const nowMs = Date.now();
  const reader = {
    eventId: 'event',
    userId: 'user',
    customerId: 'customer',
    merchantId: 'merchant',
  };
  const base = createEmptyControlState(nowMs, 1);
  const control = new QuizControlStateStore({
    ...base,
    cancelledEvents: { [reader.eventId]: { cancelledAtMs: nowMs } },
  });
  const storage = new NodeSqliteAdapter(':memory:');
  storage.exec(
    'CREATE TABLE shard_published_events(event_id TEXT, metadata_json TEXT)'
  );
  storage.exec(
    'INSERT INTO shard_published_events VALUES (?, ?)',
    reader.eventId,
    JSON.stringify({
      eventStatus: 'cancelled',
      publicationVersion: 'cancelled-version',
      endsAtMs: nowMs - 1,
      retentionExpiresAtMs: nowMs + 1000,
      merchantId: reader.merchantId,
      mode: 'live',
    })
  );

  expect(() =>
    recoverManifestActiveAttempt(storage, control, reader, nowMs)
  ).toThrow('Quiz result recovery is pending');

  control.applySnapshot({
    ...base,
    version: 2,
    publishedEvents: {
      [reader.eventId]: {
        eventStatus: 'cancelled',
        publicationVersion: 'cancelled-version',
        publishedAtMs: nowMs,
      },
    },
  });
  expect(recoverManifestActiveAttempt(storage, control, reader, nowMs)).toEqual(
    {
      availability: 'cancelled',
      eventEndsAt: new Date(nowMs - 1).toISOString(),
      serverNow: new Date(nowMs).toISOString(),
    }
  );
  storage.close();
});
