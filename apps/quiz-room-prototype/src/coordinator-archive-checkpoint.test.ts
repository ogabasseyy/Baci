import { expect, it } from 'vitest';
import {
  persistArchiveCheckpoint,
  selectRoomsForSeal,
} from './coordinator-archive-checkpoint';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('gives archiving and retry rooms a slot before filling remaining capacity', () => {
  const rows = [
    { id: 'retry-first', status: 'retry' },
    { id: 'retry-next', status: 'retry' },
    { id: 'pending', status: 'pending' },
    { id: 'archiving', status: 'archiving' },
  ];
  expect(selectRoomsForSeal(rows, 2).map((row) => row.id)).toEqual([
    'archiving',
    'retry-first',
  ]);
  expect(selectRoomsForSeal(rows.slice(0, 3), 2).map((row) => row.id)).toEqual([
    'pending',
    'retry-first',
  ]);
  expect(selectRoomsForSeal(rows.slice(0, 2), 1).map((row) => row.id)).toEqual([
    'retry-first',
  ]);
});

it('persists forward progress once and refuses stale writers and changing totals', ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  storage.exec(`
    CREATE TABLE coordinator_room_seals(
      event_id TEXT, room_id TEXT, status TEXT, manifest_json TEXT,
      last_error TEXT, attempts INTEGER
    );
    INSERT INTO coordinator_room_seals VALUES('event','room','retry',NULL,'error',0);
  `);
  const room = { room_id: 'room', manifest_json: null, attempts: 0 };
  const first = {
    archiveInProgress: true as const,
    archivedAttemptCount: 2,
    attemptCount: 4,
  };
  persistArchiveCheckpoint(storage, 'event', room, first);
  // The room has advanced in SQLite, but the second writer still holds attempts=0.
  persistArchiveCheckpoint(storage, 'event', room, {
    ...first,
    archivedAttemptCount: 3,
  });
  const after = storage.exec(
    'SELECT status,manifest_json,last_error,attempts FROM coordinator_room_seals'
  ).rows[0];
  expect(after).toEqual({
    status: 'archiving',
    manifest_json: JSON.stringify(first),
    last_error: null,
    attempts: 1,
  });
  expect(() =>
    persistArchiveCheckpoint(
      storage,
      'event',
      { ...room, manifest_json: JSON.stringify(first), attempts: 1 },
      { ...first, archivedAttemptCount: 3, attemptCount: 5 }
    )
  ).toThrow('Room archive checkpoint made no valid progress');
});
