import { describe, expect, it } from 'vitest';
import {
  buildEdgeEventMeta,
  buildShardResultRecords,
  computeQuizPublicLeaderboardAlias,
  type FinalizedEdgeEventRow,
  type MaterializedResultRow,
  mapTop100Entries,
  resolvePublicLeaderboardName,
} from './quiz-edge-auto-publish-mapper';

const SAMPLE_EVENT: FinalizedEdgeEventRow = {
  id: 'evt-1',
  merchant_id: 'merch-1',
  mode: 'live',
  status: 'completed',
  ends_at: '2026-12-01T09:15:00.000Z',
  question_count: 10,
};

const SAMPLE_ROWS: MaterializedResultRow[] = [
  {
    attempt_id: 'att-1',
    customer_id: 'cust-1',
    leaderboard_username: 'Ada',
    rank: 1,
    score: 10,
    attempt_status: 'scored',
    submitted_at: '2026-12-01T09:05:00.000Z',
    total_time_seconds: 22,
  },
  {
    attempt_id: 'att-2',
    customer_id: 'cust-2',
    leaderboard_username: 'DeletedName',
    rank: 2,
    score: 9,
    attempt_status: 'scored',
    submitted_at: null,
    total_time_seconds: null,
  },
  {
    attempt_id: 'att-3',
    customer_id: 'cust-3',
    leaderboard_username: '   ',
    rank: 3,
    score: 8,
    attempt_status: 'scored',
    submitted_at: '2026-12-01T09:07:00.000Z',
    total_time_seconds: 30,
  },
];

describe('quiz-edge-auto-publish-mapper', () => {
  it('masks suppressed, deleted, and blank leaderboard names to canonical Player-<hash> aliases', () => {
    const deleted = new Set(['cust-2']);
    const suppressed = new Set(['att-1']);
    const expected1 = computeQuizPublicLeaderboardAlias(
      SAMPLE_EVENT.id,
      'cust-1'
    );
    const expected2 = computeQuizPublicLeaderboardAlias(
      SAMPLE_EVENT.id,
      'cust-2'
    );
    const expected3 = computeQuizPublicLeaderboardAlias(
      SAMPLE_EVENT.id,
      'cust-3'
    );
    expect(expected1).toMatch(/^Player-[0-9A-F]{8}$/);
    expect(
      resolvePublicLeaderboardName(
        SAMPLE_EVENT.id,
        SAMPLE_ROWS[0],
        deleted,
        suppressed
      )
    ).toBe(expected1);
    expect(
      resolvePublicLeaderboardName(
        SAMPLE_EVENT.id,
        SAMPLE_ROWS[1],
        deleted,
        suppressed
      )
    ).toBe(expected2);
    expect(
      resolvePublicLeaderboardName(
        SAMPLE_EVENT.id,
        SAMPLE_ROWS[2],
        deleted,
        suppressed
      )
    ).toBe(expected3);
    expect(
      resolvePublicLeaderboardName(
        SAMPLE_EVENT.id,
        SAMPLE_ROWS[0],
        new Set(),
        new Set()
      )
    ).toBe('Ada');
  });

  it('maps top100 entries, event metadata, and shard records while dropping rows without userId', () => {
    const users = new Map([
      ['cust-1', 'user-1'],
      ['cust-2', 'user-2'],
    ]);
    const top100 = mapTop100Entries(
      SAMPLE_EVENT.id,
      SAMPLE_ROWS,
      users,
      new Set(['cust-2']),
      new Set()
    );
    expect(top100.map((e) => e.leaderboardUsername)).toEqual([
      'Ada',
      computeQuizPublicLeaderboardAlias(SAMPLE_EVENT.id, 'cust-2'),
      computeQuizPublicLeaderboardAlias(SAMPLE_EVENT.id, 'cust-3'),
    ]);

    const meta = buildEdgeEventMeta({
      event: {
        ...SAMPLE_EVENT,
        results_published_at: '2026-12-01T09:16:00.000Z',
      },
      nowMs: 1_000,
      endsAtMs: 900,
      participantCount: 3,
      top100,
      retentionExpiresAtMs: 9_000,
    });
    expect(meta.mode).toBe('live');
    expect(meta.publishedAtMs).toBe(Date.parse('2026-12-01T09:16:00.000Z'));
    expect(meta.retentionExpiresAtMs).toBe(9_000);

    const records = buildShardResultRecords({
      event: SAMPLE_EVENT,
      rows: SAMPLE_ROWS,
      userByCustomer: users,
      deletedCustomerIds: new Set(['cust-2']),
      suppressedAttemptIds: new Set(),
      awardAttemptIds: new Set(['att-1']),
      totalQuestions: 10,
      nowMs: 1_000,
      retentionExpiresAtMs: 9_000,
    });
    expect(records).toHaveLength(2);
    expect(records[0]?.hasAward).toBe(true);
    expect(records[1]?.leaderboardUsername).toBe(
      computeQuizPublicLeaderboardAlias(SAMPLE_EVENT.id, 'cust-2')
    );
    expect(records[1]?.totalTimeSeconds).toBe(0);
  });
});
