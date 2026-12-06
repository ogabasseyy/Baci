import type { LiveRankOrderingKey, LiveRankRangeMeta } from './live-rank';
import { findRangeIndexForKey } from './live-rank-order';

export const RANK_DIRECTORY_FANOUT = 128;

export interface RangeDirectoryEntry {
  key: string;
  version: number;
  maxKey: LiveRankOrderingKey;
  count: number;
}

/** Pages carry local subtree counts, so changing an earlier range does not
 * change every later page's bytes merely because global prefixes shifted. */
export function buildPublishedRankDirectory(
  ranges: readonly Pick<
    LiveRankRangeMeta,
    'rangeId' | 'maxKey' | 'count' | 'version'
  >[],
  resolvePageVersion: (key: string, payload: string) => number
): RangeDirectoryEntry[] {
  let level = ranges.map(({ rangeId, maxKey, count, version }) => ({
    key: `range:${rangeId}`,
    maxKey,
    count,
    version,
  }));
  for (let depth = 0; level.length > RANK_DIRECTORY_FANOUT; depth += 1) {
    const parent: RangeDirectoryEntry[] = [];
    for (let index = 0; index < level.length; index += RANK_DIRECTORY_FANOUT) {
      const page = level.slice(index, index + RANK_DIRECTORY_FANOUT);
      const last = page.at(-1);
      if (!last) break;
      const key = `directory:${depth}:${index / RANK_DIRECTORY_FANOUT}`;
      parent.push({
        key,
        version: resolvePageVersion(key, JSON.stringify(page)),
        count: page.reduce((sum, entry) => sum + entry.count, 0),
        maxKey: last.maxKey,
      });
    }
    level = parent;
  }
  return level;
}

export async function findPublishedRankRange(
  root: readonly RangeDirectoryEntry[],
  locator: LiveRankOrderingKey,
  readPage: (key: string, version: number) => Promise<RangeDirectoryEntry[]>
): Promise<{ key: string; version: number; prefixBeforeCount: number } | null> {
  let level = root;
  let prefixBeforeCount = 0;
  // Three 128-way page reads cover more ranges than any supported event can
  // contain. A malformed internal directory cannot trigger unbounded reads.
  for (let depth = 0; depth <= 3; depth += 1) {
    if (level.length > RANK_DIRECTORY_FANOUT) return null;
    const index = findRangeIndexForKey(level, locator);
    const child = level[index];
    if (!child) return null;
    for (const preceding of level.slice(0, index)) {
      prefixBeforeCount += preceding.count;
    }
    if (child.key.startsWith('range:')) {
      return { key: child.key, version: child.version, prefixBeforeCount };
    }
    if (!child.key.startsWith('directory:') || depth === 3) return null;
    level = await readPage(child.key, child.version);
  }
  return null;
}
