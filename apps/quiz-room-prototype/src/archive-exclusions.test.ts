import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('looks up exclusions for a full archive page in one bounded query', async () => {
    const page = Array.from({ length: 32 }, (_, i) =>
      attempt(`attempt-${i}`, `customer-${i}`)
    );
    exclusions.storePage({
      deletedCustomerIds: ['customer-1'],
      blockedCustomerIds: ['customer-3'],
      blockedAttemptIds: ['attempt-5'],
      suppressedAttemptIds: ['attempt-5', 'attempt-6'],
      nextCursor: null,
    });
    const exec = vi.spyOn(db, 'exec');

    const ranked = await exclusions.eligible('event', page);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(ranked.map((row) => row.attemptId)).toEqual(
      page
        .filter((_, index) => ![1, 3, 5].includes(index))
        .map((row) => row.attemptId)
    );
    expect(
      ranked.find((row) => row.attemptId === 'attempt-6')?.leaderboardUsername
    ).toBe(await quizPublicLeaderboardAlias('event', 'customer-6'));

    await expect(exclusions.eligible('event', [])).resolves.toEqual([]);
    expect(exec).toHaveBeenCalledTimes(1);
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
