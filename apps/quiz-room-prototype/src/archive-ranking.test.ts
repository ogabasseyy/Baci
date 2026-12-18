import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ArchiveAttempt, ArchiveRanking } from './archive-ranking';
import { quizPublicLeaderboardAlias } from './crypto';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

function attempt(
  attemptId: string,
  overrides: Partial<ArchiveAttempt> = {}
): ArchiveAttempt {
  return {
    attemptId,
    customerId: attemptId,
    userId: attemptId,
    merchantId: 'merchant',
    leaderboardUsername: attemptId,
    status: 'scored',
    score: 8,
    elapsedMs: 100,
    submittedAtMs: 1_000,
    blocked: false,
    deleted: false,
    totalQuestions: 10,
    ...overrides,
  };
}

describe('archive ranking', () => {
  let storage: NodeSqliteAdapter;
  let ranking: ArchiveRanking;

  beforeEach(() => {
    storage = new NodeSqliteAdapter();
    ranking = new ArchiveRanking(storage);
  });
  afterEach(() => storage.close());

  it('ranks eligible customers by score, elapsed time, submission, and attempt ID', () => {
    ranking.add([
      attempt('tie-b'),
      attempt('late', { submittedAtMs: 1_001 }),
      attempt('slow', { elapsedMs: 101 }),
      attempt('tie-a'),
      attempt('winner', { score: 9, elapsedMs: 500 }),
      attempt('other-for-winner', { customerId: 'winner', score: 7 }),
      attempt('blocked', { score: 10, blocked: true }),
      attempt('deleted', { score: 10, deleted: true }),
      attempt('incomplete', { score: 10, submittedAtMs: null }),
      attempt('cancelled', { score: 10, status: 'event_cancelled' }),
    ]);

    expect(ranking.count()).toBe(5);
    expect(ranking.page(0, 2)).toMatchObject([
      { attemptId: 'winner', rank: 1 },
      { attemptId: 'tie-a', rank: 2 },
    ]);
    expect(ranking.page(2, 2)).toMatchObject([
      { attemptId: 'tie-b', rank: 3 },
      { attemptId: 'late', rank: 4 },
    ]);
    expect(ranking.page(4, 2)).toMatchObject([{ attemptId: 'slow', rank: 5 }]);
    expect(ranking.page(5, 2)).toEqual([]);
  });

  it('replaces a disqualified best attempt with its eligible alternate and excludes a blocked customer', () => {
    ranking.add([
      attempt('leader', { customerId: 'first', score: 10 }),
      attempt('alternate', { customerId: 'first', score: 7 }),
      attempt('second', { customerId: 'banned', score: 9 }),
      attempt('backup', { customerId: 'banned', score: 6 }),
      attempt('survivor', { score: 8 }),
    ]);
    ranking.page(0, 1);

    expect(ranking.excludeModerated(['leader'], ['banned'])).toBe(true);
    expect(ranking.excludeModerated(['leader'], ['banned'])).toBe(false);
    expect(ranking.count()).toBe(2);
    expect(ranking.page(0, 2)).toMatchObject([
      { attemptId: 'survivor', rank: 1 },
      { attemptId: 'alternate', rank: 2 },
    ]);
  });

  it('aliases suppressed attempts and every attempt of a deleted customer without changing ranks', async () => {
    ranking.add([
      attempt('suppressed', { score: 9 }),
      attempt('deleted-rank', { customerId: 'deleted' }),
      attempt('alternate', { customerId: 'deleted', score: 7 }),
    ]);
    const aliases = await ranking.prepareIdentityAliases(
      'event',
      ['suppressed'],
      ['deleted']
    );
    expect(ranking.applyIdentityAliases(aliases)).toBe(true);
    const deletedAlias = await quizPublicLeaderboardAlias('event', 'deleted');
    expect(ranking.page(0, 2)).toMatchObject([
      {
        attemptId: 'suppressed',
        rank: 1,
        leaderboardUsername: await quizPublicLeaderboardAlias(
          'event',
          'suppressed'
        ),
      },
      { attemptId: 'deleted-rank', rank: 2, leaderboardUsername: deletedAlias },
    ]);
    ranking.exclude(['deleted-rank']);
    expect(ranking.page(1, 1)).toMatchObject([
      { attemptId: 'alternate', rank: 2, leaderboardUsername: deletedAlias },
    ]);
    expect(
      ranking.applyIdentityAliases(
        await ranking.prepareIdentityAliases(
          'event',
          ['suppressed'],
          ['deleted']
        )
      )
    ).toBe(false);
  });

  it('reranks from a fresh anchor after an exclusion and ignores a replayed page', () => {
    const winner = attempt('winner', { score: 10 });
    const alternate = attempt('alternate', { customerId: 'winner', score: 7 });
    ranking.add([winner, alternate, attempt('second')]);
    expect(ranking.page(0, 1)).toMatchObject([
      { attemptId: 'winner', rank: 1 },
    ]);

    ranking.exclude(['winner', 'missing']);
    ranking.add([winner, alternate]);
    ranking.exclude(['winner']);

    expect(ranking.count()).toBe(2);
    // This reuses the prior numeric offset after the old anchor was discarded.
    expect(ranking.page(1, 1)).toMatchObject([
      { attemptId: 'alternate', rank: 2 },
    ]);
    expect(ranking.page(0, 1)).toMatchObject([
      { attemptId: 'second', rank: 1 },
    ]);
  });
});
