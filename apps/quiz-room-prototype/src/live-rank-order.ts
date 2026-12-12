import type { LiveRankOrderingKey, LiveRankRangeMeta } from './live-rank';

/**
 * Exact rank comparator matching `private.quiz_ranked_candidates_v2`:
 * `(score DESC, elapsedMs ASC, submittedAtMs ASC, attemptId ASC)`.
 * Returns `< 0` if `a` ranks better (higher) than `b`.
 */
export function compareLiveRankKeys(
  a: LiveRankOrderingKey,
  b: LiveRankOrderingKey
): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
  if (a.submittedAtMs !== b.submittedAtMs)
    return a.submittedAtMs - b.submittedAtMs;
  if (a.attemptId < b.attemptId) return -1;
  if (a.attemptId > b.attemptId) return 1;
  return 0;
}

export function toOrderingKey(entry: LiveRankOrderingKey): LiveRankOrderingKey {
  return {
    score: entry.score,
    elapsedMs: entry.elapsedMs,
    submittedAtMs: entry.submittedAtMs,
    attemptId: entry.attemptId,
  };
}

export function binarySearchEntries(
  entries: readonly LiveRankOrderingKey[],
  target: LiveRankOrderingKey
): { found: boolean; index: number } {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = entries[mid];
    if (!item) break;
    const cmp = compareLiveRankKeys(item, target);
    if (cmp < 0) {
      lo = mid + 1;
    } else if (cmp > 0) {
      hi = mid;
    } else {
      return { found: true, index: mid };
    }
  }
  return { found: false, index: lo };
}

export function findRangeIndexForKey(
  ranges: readonly Pick<LiveRankRangeMeta, 'maxKey'>[],
  key: LiveRankOrderingKey
): number {
  if (ranges.length === 0) return 0;
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (!r) break;
    if (compareLiveRankKeys(key, r.maxKey) <= 0) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
}
