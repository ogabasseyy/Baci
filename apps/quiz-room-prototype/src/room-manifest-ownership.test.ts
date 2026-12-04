import { expect, it } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { ownsManifestAttempt } from './room-manifest-ownership';

it('proves private ownership from existing room rows without initializing an empty room', () => {
  const storage = new NodeSqliteAdapter(':memory:');
  const reader = {
    eventId: 'event',
    userId: 'user',
    customerId: 'customer',
    attemptId: 'attempt',
  };
  expect(ownsManifestAttempt(storage, reader)).toBe(false);
  expect(storage.exec('SELECT name FROM sqlite_master').rows).toEqual([]);

  storage.exec('CREATE TABLE room_meta(key TEXT, value_json TEXT)');
  storage.exec(
    'CREATE TABLE room_attempts(attempt_id TEXT, user_id TEXT, customer_id TEXT)'
  );
  storage.exec(
    "INSERT INTO room_meta VALUES ('config', ?)",
    JSON.stringify({
      eventId: reader.eventId,
      mode: 'live',
      admissionSettlementVersion: 'v2_edge_manifest',
    })
  );
  storage.exec(
    'INSERT INTO room_attempts VALUES (?,?,?)',
    reader.attemptId,
    reader.userId,
    reader.customerId
  );

  expect(ownsManifestAttempt(storage, reader)).toBe(true);
  expect(ownsManifestAttempt(storage, { ...reader, userId: 'other' })).toBe(
    false
  );
  expect(ownsManifestAttempt(storage, { ...reader, customerId: 'other' })).toBe(
    false
  );
  expect(ownsManifestAttempt(storage, { ...reader, attemptId: 'other' })).toBe(
    false
  );
  expect(ownsManifestAttempt(storage, { ...reader, eventId: 'other' })).toBe(
    false
  );
  storage.close();
});
