import { expect, it } from 'vitest';
import { buildConfig } from '../test/fixtures/room-closure-config';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { readManifestAttemptPendingAt } from './room-manifest-recovery';

it('returns a pending deadline only for a live manifest event and its owned recoverable attempt', async ({
  onTestFinished,
}) => {
  const endsAtMs = 1_800_000_000_000;
  const config = {
    ...(await buildConfig(endsAtMs)),
    mode: 'live' as const,
    admissionSettlementVersion: 'v2_edge_manifest' as const,
  };
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  storage.exec(`
    CREATE TABLE room_attempts (attempt_id TEXT, user_id TEXT, customer_id TEXT, status TEXT);
    INSERT INTO room_attempts VALUES
      ('started', 'user', 'customer', 'started'),
      ('submitted', 'user', 'customer', 'submitted'),
      ('disqualified', 'user', 'customer', 'disqualified');
  `);
  const reader = {
    eventId: config.eventId,
    attemptId: 'started',
    userId: 'user',
    customerId: 'customer',
  };

  expect(readManifestAttemptPendingAt(storage, config, reader)).toBe(endsAtMs);
  expect(
    readManifestAttemptPendingAt(storage, config, {
      ...reader,
      attemptId: 'submitted',
    })
  ).toBe(endsAtMs);
  for (const mismatch of [
    { eventId: 'other-event' },
    { userId: 'other-user' },
    { customerId: 'other-customer' },
    { attemptId: 'disqualified' },
    { attemptId: 'missing' },
  ]) {
    expect(
      readManifestAttemptPendingAt(storage, config, { ...reader, ...mismatch })
    ).toBeNull();
  }
  expect(
    readManifestAttemptPendingAt(storage, { ...config, mode: 'test' }, reader)
  ).toBeNull();
  expect(
    readManifestAttemptPendingAt(
      storage,
      { ...config, admissionSettlementVersion: 'v1_pg_admissions' },
      reader
    )
  ).toBeNull();
});
