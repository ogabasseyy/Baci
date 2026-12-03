import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArchiveExclusions } from './archive-exclusions';
import type { ArchiveAttempt } from './archive-ranking';
import { quizPublicLeaderboardAlias } from './crypto';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

function attempt(attemptId: string, customerId: string): ArchiveAttempt {
  return {
    attemptId,
    customerId,
    userId: 'user',
    merchantId: 'merchant',
    leaderboardUsername: 'Private name',
    status: 'submitted',
    score: 1,
    elapsedMs: 2,
    submittedAtMs: 3,
    blocked: false,
    deleted: false,
    totalQuestions: 1,
  };
}

describe('ArchiveExclusions', () => {
  let db: NodeSqliteAdapter;
  let exclusions: ArchiveExclusions;

  beforeEach(() => {
    db = new NodeSqliteAdapter();
    exclusions = new ArchiveExclusions(db);
  });
  afterEach(() => db.close());

  it('replays a frozen page and applies exclusions before aliasing', async () => {
    const page = {
      deletedCustomerIds: ['deleted'],
      blockedCustomerIds: ['blocked'],
      blockedAttemptIds: ['banned'],
      suppressedAttemptIds: ['masked', 'banned'],
      nextCursor: 'next-page',
    };
    expect(exclusions.storePage(page)).toBe('next-page');
    expect(exclusions.storePage(page)).toBe('next-page');
    const keep = attempt('keep', 'visible');
    const masked = attempt('masked', 'suppressed');
    const ranked = await exclusions.eligible('event', [
      attempt('a1', 'deleted'),
      attempt('a2', 'blocked'),
      attempt('banned', 'test-customer'),
      keep,
      masked,
    ]);
    expect(ranked).toEqual([
      keep,
      {
        ...masked,
        leaderboardUsername: await quizPublicLeaderboardAlias(
          'event',
          masked.customerId
        ),
      },
    ]);
  });

  it('rejects a malformed page without storing its earlier valid entries', async () => {
    expect(() =>
      exclusions.storePage({
        deletedCustomerIds: ['customer'],
        blockedCustomerIds: [],
        blockedAttemptIds: [],
        suppressedAttemptIds: [42],
        nextCursor: null,
      })
    ).toThrow('Invalid frozen exclusions');
    const existing = attempt('a1', 'customer');
    await expect(exclusions.eligible('event', [existing])).resolves.toEqual([
      existing,
    ]);
  });
});
