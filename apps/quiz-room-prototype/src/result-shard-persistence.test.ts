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
