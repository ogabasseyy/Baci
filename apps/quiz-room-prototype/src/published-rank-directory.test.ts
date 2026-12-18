import { expect, it } from 'vitest';
import {
  buildPublishedRankDirectory,
  findPublishedRankRange,
  RANK_DIRECTORY_FANOUT,
  type RangeDirectoryEntry,
} from './published-rank-directory';

function range(index: number) {
  return {
    rangeId: `r${index}`,
    maxKey: {
      score: -index,
      elapsedMs: 1000,
      submittedAtMs: 1_800_000_000_000,
      attemptId: '01234567-0123-0123-0123-0123456789ab',
    },
    count: 1 + (index % 10),
    version: 42,
  };
}

it('routes across a raw directory larger than one megabyte using one exact-version page', async () => {
  const ranges = Array.from({ length: 8_000 }, (_, index) => range(index));
  expect(JSON.stringify(ranges).length).toBeGreaterThan(1024 * 1024);
  const pages = new Map<string, string>();
  const root = buildPublishedRankDirectory(ranges, (key, payload) => {
    pages.set(key, payload);
    return pages.size;
  });
  expect(root.length).toBeLessThanOrEqual(RANK_DIRECTORY_FANOUT);
  expect(JSON.stringify(root).length).toBeLessThan(20_000);
  expect([...pages.values()].every((page) => page.length < 25_000)).toBe(true);

  for (const index of [0, 127, 128, 129, 7_999]) {
    const target = range(index);
    const reads: [string, number][] = [];
    expect(
      await findPublishedRankRange(root, target.maxKey, (key, version) => {
        reads.push([key, version]);
        const payload = pages.get(key);
        if (!payload) throw Error('Missing page');
        return Promise.resolve(JSON.parse(payload) as RangeDirectoryEntry[]);
      })
    ).toEqual({
      key: `range:r${index}`,
      version: target.version,
      prefixBeforeCount: ranges
        .slice(0, index)
        .reduce((sum, row) => sum + row.count, 0),
    });
    const pageIndex = Math.floor(index / RANK_DIRECTORY_FANOUT);
    expect(reads).toEqual([[`directory:0:${pageIndex}`, pageIndex + 1]]);
  }
});

it('keeps sibling page bytes stable when an earlier range changes without splitting', () => {
  const ranges = Array.from({ length: 1_000 }, (_, index) => range(index));
  const prior = new Map<string, { payload: string; version: number }>();
  let sequence = 0;
  const resolve = (key: string, payload: string) => {
    const cached = prior.get(key);
    if (cached?.payload === payload) return cached.version;
    sequence += 1;
    prior.set(key, { payload, version: sequence });
    return sequence;
  };
  const before = buildPublishedRankDirectory(ranges, resolve);
  const changed = ranges.map((item, index) =>
    index === 100 ? { ...item, count: item.count + 1, version: 43 } : item
  );
  const after = buildPublishedRankDirectory(changed, resolve);
  expect(after[0]?.version).toBeGreaterThan(before[0]?.version ?? 0);
  expect(after.slice(1)).toEqual(before.slice(1));
});

it('accumulates branch counts across two directory levels', async () => {
  const lastIndex = RANK_DIRECTORY_FANOUT ** 2 + 1;
  const ranges = Array.from({ length: lastIndex + 1 }, (_, index) =>
    range(index)
  );
  const pages = new Map<string, RangeDirectoryEntry[]>();
  const root = buildPublishedRankDirectory(ranges, (key, payload) => {
    pages.set(key, JSON.parse(payload) as RangeDirectoryEntry[]);
    return 42;
  });

  const reads: string[] = [];
  const match = await findPublishedRankRange(
    root,
    range(lastIndex).maxKey,
    (key) => {
      reads.push(key);
      return Promise.resolve(pages.get(key) ?? []);
    }
  );
  expect(reads).toEqual(['directory:1:1', 'directory:0:128']);
  expect(match).toEqual({
    key: `range:r${lastIndex}`,
    version: 42,
    prefixBeforeCount: ranges
      .slice(0, lastIndex)
      .reduce((sum, item) => sum + item.count, 0),
  });
});
