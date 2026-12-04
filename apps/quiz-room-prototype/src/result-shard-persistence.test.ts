import { describe, expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  type PublishedShardEventMetadata,
  ResultShardEngine,
} from './result-shard';
import { ResultShardPersistence } from './result-shard-persistence';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';

function sampleMeta(): PublishedShardEventMetadata {
  return {
    eventId: EVENT_ID,
    merchantId: '22222222-2222-4222-8222-222222222222',
    mode: 'live',
    eventStatus: 'completed',
    publishedAtMs: 1_760_000_000_000,
    endsAtMs: 1_759_999_990_000,
    participantCount: 0,
    top100: [],
    retentionExpiresAtMs: 1_760_604_800_000,
  };
}

describe('ResultShardPersistence', () => {
  it('tracks resumable materialization progress monotonically and clears on purge', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState: new QuizControlStateStore(
        createEmptyControlState(1_760_000_000_000, 1)
      ),
    });

    expect(shard.isEventMaterialized(EVENT_ID)).toEqual({
      materialized: false,
      nextOffset: 0,
      publishedAtMs: null,
    });

    shard.recordMaterializationProgress(EVENT_ID, 500, false, 1_000);
    shard.recordMaterializationProgress(EVENT_ID, 250, false, 1_100);
    expect(shard.isEventMaterialized(EVENT_ID)).toEqual({
      materialized: false,
      nextOffset: 500,
      publishedAtMs: null,
    });

    shard.recordMaterializationProgress(EVENT_ID, 750, true, 2_000);
    expect(shard.isEventMaterialized(EVENT_ID)).toEqual({
      materialized: true,
      nextOffset: 750,
      publishedAtMs: 2_000,
    });

    shard.purgeEventData(EVENT_ID);
    expect(shard.isEventMaterialized(EVENT_ID)).toEqual({
      materialized: false,
      nextOffset: 0,
      publishedAtMs: null,
    });
    storage.close();
  });

  it('reinitializes version-aware storage after the shard is wiped', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    try {
      const meta = { ...sampleMeta(), publicationVersion: 'version-a' };
      const shard = new ResultShardEngine({ shardIndex: 0, storage });
      shard.materializeResultsBatch(meta, []);
      shard.deleteAllIfRetentionExpired(meta.retentionExpiresAtMs);
      shard.materializeResultsBatch(
        { ...meta, publicationVersion: 'version-b' },
        []
      );
      expect(
        storage.exec(
          "SELECT json_extract(metadata_json,'$.publicationVersion') AS version FROM shard_published_events"
        ).rows
      ).toEqual([{ version: 'version-b' }]);
    } finally {
      storage.close();
    }
  });

  it('purges metadata on empty attempt shards via purgeExpiredEvents alarm sweep', () => {
    const meta = sampleMeta();
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState: new QuizControlStateStore({
        ...createEmptyControlState(meta.publishedAtMs, 1),
        publishedEvents: {
          [meta.eventId]: {
            publishedAtMs: meta.publishedAtMs,
            eventStatus: 'completed',
          },
        },
      }),
    });
    shard.materializeResultsBatch(meta, [], { publishMetadata: true });

    const before = shard.purgeExpiredEvents(meta.retentionExpiresAtMs - 1);
    expect(before.purgedEventIds).toEqual([]);
    expect(before.nextRetentionMs).toBe(meta.retentionExpiresAtMs);

    const after = shard.purgeExpiredEvents(meta.retentionExpiresAtMs);
    expect(after.purgedEventIds).toEqual([meta.eventId]);
    expect(after.nextRetentionMs).toBeNull();
    storage.close();
  });
});

it('upgrades a legacy result table without changing its stored rows', () => {
  const storage = new NodeSqliteAdapter(':memory:');
  try {
    storage.exec(`
      CREATE TABLE shard_results (
        event_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (event_id, attempt_id)
      ) WITHOUT ROWID;
      INSERT INTO shard_results VALUES ('event', 'attempt', 'user');
    `);
    const persistence = new ResultShardPersistence(storage);

    persistence.ensureSchemaSync();
    new ResultShardPersistence(storage).ensureSchemaSync();

    expect(
      storage.exec(
        'SELECT event_id, attempt_id, publication_version FROM shard_results'
      ).rows
    ).toEqual([
      { event_id: 'event', attempt_id: 'attempt', publication_version: null },
    ]);
  } finally {
    storage.close();
  }
});

it('pins a committed publication version and excludes stale attempts from the current player lookup', () => {
  const storage = new NodeSqliteAdapter(':memory:');
  try {
    const persistence = new ResultShardPersistence(storage);
    const meta = sampleMeta();
    const record = {
      eventId: meta.eventId,
      attemptId: 'stale',
      merchantId: meta.merchantId,
      userId: 'player',
      customerId: 'customer',
      leaderboardUsername: ' Player ',
      rank: 1,
      score: 8,
      totalQuestions: 10,
      attemptStatus: 'scored' as const,
      submittedAtMs: meta.endsAtMs,
      totalTimeSeconds: 12,
      hasAward: false,
      retentionExpiresAtMs: meta.retentionExpiresAtMs,
    };
    persistence.materializeResultsBatch(meta, [record]);
    persistence.materializeResultsBatch(meta, [
      { ...record, leaderboardUsername: 'Changed on legacy replay' },
    ]);
    expect(
      persistence.getCurrentPlayer(meta.eventId, record.userId, undefined)
    ).toMatchObject({
      attempt_id: 'stale',
      publication_version: null,
      leaderboard_username: 'Player',
    });
    const committed = { ...meta, publicationVersion: 'version-a' };
    const current = { ...record, attemptId: 'current', rank: 2 };
    persistence.materializeResultsBatch(committed, [current]);
    persistence.materializeResultsBatch(committed, [
      { ...current, score: 9, leaderboardUsername: ' Quiz Alias ' },
    ]);

    expect(
      persistence.getCurrentPlayer(meta.eventId, record.userId, 'version-a')
    ).toMatchObject({
      attempt_id: 'current',
      publication_version: 'version-a',
      leaderboard_username: 'Quiz Alias',
      rank: 2,
      score: 9,
    });
    for (const conflicting of [
      meta,
      { ...meta, publicationVersion: 'version-b' },
    ]) {
      expect(() =>
        persistence.materializeResultsBatch(
          conflicting,
          [{ ...current, rank: 1 }],
          { publishMetadata: false }
        )
      ).toThrow('Result publication version conflict');
    }
    expect(
      persistence.getCurrentPlayer(meta.eventId, record.userId, 'version-b')
    ).toBeUndefined();
    expect(
      persistence.getCurrentPlayer(meta.eventId, record.userId, 'version-a')
    ).toMatchObject({ rank: 2 });
    persistence.materializeResultsBatch(committed, [
      { ...current, attemptId: 'excluded', rank: 1 },
    ]);
    expect(
      persistence.getCurrentPlayer(
        meta.eventId,
        record.userId,
        'version-a',
        (row) => row.attempt_id !== 'excluded'
      )
    ).toMatchObject({ attempt_id: 'current', rank: 2 });
  } finally {
    storage.close();
  }
});
