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

      // Instance A: merchant-a consumes its 2 allowed tokens (global = 2/4)
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-a')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-a')
      ).resolves.toBe(true);
      // 3rd attempt on merchant-a rejects atomically in Lua WITHOUT consuming a global token
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-a')
      ).resolves.toBe(false);

      // Simulate fresh serverless Instance B (fresh module state sharing only Redis)
      vi.resetModules();
      const instanceB = await import('./gigl-merchant-probe-budget');

      // Instance B still gets both remaining global tokens (3/4 and 4/4) — zero global tokens stranded!
      await expect(
        instanceB.giglMerchantProbeBudget.tryConsume('merchant-b')
      ).resolves.toBe(true);
      await expect(
        instanceB.giglMerchantProbeBudget.tryConsume('merchant-b')
      ).resolves.toBe(true);
      // 5th global probe across the fleet is rejected by global_exhausted
      await expect(
        instanceB.giglMerchantProbeBudget.tryConsume('merchant-c')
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

      // Consume 3 of 4 global tokens first (merchant-a x2, merchant-b x1)
      mockGetRedis.mockReturnValue(sharedRedis);
      await giglMerchantProbeBudget.tryConsume('merchant-a');
      await giglMerchantProbeBudget.tryConsume('merchant-a');
      await giglMerchantProbeBudget.tryConsume('merchant-b');

      // 4th global token on Instance A stalls past 2s local deadline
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

      const stalledOnInstanceA =
        giglMerchantProbeBudget.tryConsume('merchant-b');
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

  it('enforces both merchant (2/10m) and platform-global (4/10m) caps in local dev fallback and replenishes after expiry', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(false);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-2')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-2')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-3')
      ).resolves.toBe(false);

      vi.advanceTimersByTime(
        giglMerchantProbeBudget.MERCHANT_DISCOVERY_WINDOW_MS + 1
      );
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
