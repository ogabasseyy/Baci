import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetRedis } = vi.hoisted(() => ({
  mockGetRedis: vi.fn<() => object | null>(() => null),
}));

vi.mock('@/lib/redis', () => ({
  getRedis: () => mockGetRedis(),
}));

import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

function createFakeSharedRedis() {
  const sortedSets = new Map<string, Map<string, number>>();
  return {
    sortedSets,
    eval: vi.fn(async (_script: string, keys: string[], args: string[]) => {
      const now = Number(args[0]);
      const windowMs = Number(args[1]);
      const merchantLimit = Number(args[2]);
      const globalLimit = Number(args[3]);
      const tokenId = args[4] ?? '';
      const cutoff = now - windowMs;
      const [merchantKey = '', globalKey = ''] = keys;

      for (const key of [merchantKey, globalKey]) {
        const bucket = sortedSets.get(key);
        if (!bucket) continue;
        for (const [member, score] of bucket) {
          if (score <= cutoff) bucket.delete(member);
        }
      }

      if ((sortedSets.get(merchantKey)?.size ?? 0) >= merchantLimit) {
        return 'merchant_exhausted';
      }
      if ((sortedSets.get(globalKey)?.size ?? 0) >= globalLimit) {
        return 'global_exhausted';
      }

      for (const key of [merchantKey, globalKey]) {
        const bucket = sortedSets.get(key) ?? new Map<string, number>();
        bucket.set(tokenId, now);
        sortedSets.set(key, bucket);
      }
      return 'ok';
    }),
    zrem: vi.fn(async (key: string, member: string) => {
      sortedSets.get(key)?.delete(member);
      return 1;
    }),
  };
}

describe('giglMerchantProbeBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    giglMerchantProbeBudget.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('atomically enforces merchant and global caps across separate serverless instances without stranding global tokens when a merchant is exhausted', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sharedRedis = createFakeSharedRedis();
      mockGetRedis.mockReturnValue(sharedRedis);

      // Instance A: merchant-1..4 consume 8 tokens (4 unrelated products across 2 merchants do NOT starve a 5th merchant!)
      for (const id of ['m-1', 'm-2', 'm-3', 'm-4', 'm-5']) {
        await expect(giglMerchantProbeBudget.tryConsume(id)).resolves.toBe(
          true
        );
        await expect(giglMerchantProbeBudget.tryConsume(id)).resolves.toBe(
          true
        );
      }
      // 3rd attempt on m-1 rejects atomically in Lua WITHOUT consuming a global token (global remains 10/24)
      await expect(giglMerchantProbeBudget.tryConsume('m-1')).resolves.toBe(
        false
      );

      // Simulate fresh serverless Instance B (fresh module state sharing only Redis)
      vi.resetModules();
      const instanceB = await import('./gigl-merchant-probe-budget');

      // Exhaust remaining 14 global slots across m-6..m-12 (7 merchants x 2 = 14 -> 24/24 global)
      for (let idx = 6; idx <= 12; idx += 1) {
        await expect(
          instanceB.giglMerchantProbeBudget.tryConsume(`m-${idx}`)
        ).resolves.toBe(true);
        await expect(
          instanceB.giglMerchantProbeBudget.tryConsume(`m-${idx}`)
        ).resolves.toBe(true);
      }
      // 25th global probe across the fleet is rejected by global_exhausted
      await expect(
        instanceB.giglMerchantProbeBudget.tryConsume('m-13')
      ).resolves.toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('releases late-resolving Redis tokens directly in shared Redis so another serverless instance can use that global slot', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sharedRedis = createFakeSharedRedis();
      const realEval = sharedRedis.eval.getMockImplementation();
      if (!realEval) throw new Error('Expected eval mock implementation');
      let releaseDelayedEval!: () => void;

      // Consume 23 of 24 global tokens first across m-1..m-12
      mockGetRedis.mockReturnValue(sharedRedis);
      for (let idx = 1; idx <= 11; idx += 1) {
        await giglMerchantProbeBudget.tryConsume(`m-${idx}`);
        await giglMerchantProbeBudget.tryConsume(`m-${idx}`);
      }
      await giglMerchantProbeBudget.tryConsume('m-12');

      // 24th global token on Instance A stalls past 2s local deadline
      sharedRedis.eval.mockImplementationOnce(
        (_script: string, keys: string[], args: string[]) =>
          new Promise<'ok' | 'merchant_exhausted' | 'global_exhausted'>(
            (resolve) => {
              releaseDelayedEval = () => {
                void realEval(_script, keys, args).then(resolve);
              };
            }
          )
      );

      const stalledOnInstanceA = giglMerchantProbeBudget.tryConsume('m-12');
      await vi.advanceTimersByTimeAsync(2_050);
      await expect(stalledOnInstanceA).resolves.toBe(false);

      // Late eval commits and immediately triggers Redis ZREM cleanup
      releaseDelayedEval();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // Fresh serverless Instance B immediately claims the 4th global slot from shared Redis!
      vi.resetModules();
      const instanceB = await import('./gigl-merchant-probe-budget');
      await expect(
        instanceB.giglMerchantProbeBudget.tryConsume('merchant-c')
      ).resolves.toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed on Redis errors, empty merchantId, or unconfigured Redis in production/Vercel runtimes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({
        eval: vi.fn().mockRejectedValue(new Error('upstash reset')),
        zrem: vi.fn(),
      });
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-down')
      ).resolves.toBe(false);
      await expect(giglMerchantProbeBudget.tryConsume('')).resolves.toBe(false);

      vi.stubEnv('NODE_ENV', 'production');
      mockGetRedis.mockReturnValue(null);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-prod-no-redis')
      ).resolves.toBe(false);
    } finally {
      vi.unstubAllEnvs();
      warnSpy.mockRestore();
    }
  });

  it('enforces both merchant (2/10m) and platform-global (24/10m) caps in local dev fallback and does not let 4 products starve a 5th merchant', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);

      vi.advanceTimersByTime(1_000);
      for (let idx = 2; idx <= 12; idx += 1) {
        await expect(
          giglMerchantProbeBudget.tryConsume(`merchant-${idx}`)
        ).resolves.toBe(true);
        await expect(
          giglMerchantProbeBudget.tryConsume(`merchant-${idx}`)
        ).resolves.toBe(true);
      }
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(false);
      // Global exhaustion must NOT consume merchant-13's per-merchant tokens
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-13')
      ).resolves.toBe(false);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-13')
      ).resolves.toBe(false);

      // Expire only merchant-1's 2 earlier tokens; merchant-13 still has full 2-token merchant quota
      vi.advanceTimersByTime(
        giglMerchantProbeBudget.MERCHANT_DISCOVERY_WINDOW_MS - 1_000 + 1
      );
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-13')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-13')
      ).resolves.toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
