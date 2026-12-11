import { expect, it } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { readCurrentPlayer } from './read-current-player';

it('reads the caller in the exact event and publication, skipping ineligible rows', ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  storage.exec(`
    CREATE TABLE shard_results (
      event_id TEXT, user_id TEXT, publication_version TEXT, attempt_id TEXT, rank INTEGER
    );
    INSERT INTO shard_results VALUES
      ('other-event', 'caller', 'version-a', 'other-event', 1),
      ('event', 'other-user', 'version-a', 'other-user', 1),
      ('event', 'caller', 'version-b', 'other-version', 1),
      ('event', 'caller', NULL, 'legacy', 7),
      ('event', 'caller', 'version-a', 'excluded', 4),
      ('event', 'caller', 'version-a', 'eligible', 5);
  `);

  expect(
    readCurrentPlayer(storage, 'event', 'caller', undefined)
  ).toMatchObject({
    attempt_id: 'legacy',
  });
  expect(
    readCurrentPlayer(storage, 'event', 'caller', 'version-a')
  ).toMatchObject({
    attempt_id: 'excluded',
  });
  expect(
    readCurrentPlayer(
      storage,
      'event',
      'caller',
      'version-a',
      (row) => row.attempt_id !== 'excluded'
    )
  ).toMatchObject({ attempt_id: 'eligible', rank: 5 });
  expect(
    readCurrentPlayer(storage, 'event', 'caller', 'version-a', () => false)
  ).toBeUndefined();
});
