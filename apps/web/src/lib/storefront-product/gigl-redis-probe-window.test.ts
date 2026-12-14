import type { Redis } from '@upstash/redis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { giglRedisProbeWindow } from './gigl-redis-probe-window';

describe('giglRedisProbeWindow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases late-resolved tokens directly in shared Redis via zrem so any serverless instance can reclaim capacity', async () => {
    const sharedSets = new Map<string, Set<string>>();
    let resolveLateEval!: (outcome: string) => void;

    const redis = {
      eval: vi.fn((_script: string, keys: string[], args: string[]) => {
        const tokenId = args[4] ?? '';
        return new Promise<string>((resolve) => {
          resolveLateEval = (outcome: string) => {
            if (outcome === 'ok') {
              for (const key of keys) {
                const set = sharedSets.get(key) ?? new Set<string>();
                set.add(tokenId);
                sharedSets.set(key, set);
              }
            }
            resolve(outcome);
          };
        });
      }),
      zrem: vi.fn(async (key: string, member: string) => {
        sharedSets.get(key)?.delete(member);
        return 1;
      }),
    } as unknown as Redis;

    const timedOutAttempt = expect(
      giglRedisProbeWindow.tryConsumeAtomicMultiBucket({
        redis,
        merchantId: 'm-1',
        merchantLimit: 2,
        globalLimit: 4,
        windowMs: 600_000,
        now: Date.now(),
      })
    ).rejects.toThrow(/timeout/i);

    await vi.advanceTimersByTimeAsync(2_050);
    await timedOutAttempt;

    // Late Redis Lua response committed the token, then zrem immediately cleans both keys in shared Redis
    resolveLateEval('ok');
    await Promise.resolve();
    await Promise.resolve();

    expect(redis.zrem).toHaveBeenCalledTimes(2);
    expect(
      sharedSets.get('baci:gigl-schema-probe:merchant:m-1')?.size ?? 0
    ).toBe(0);
    expect(sharedSets.get('baci:gigl-schema-probe:global')?.size ?? 0).toBe(0);
  });

  it('releases tokens even when Lua eval resolves in the exact same timer tick right after the 2s deadline fires', async () => {
    const sharedSets = new Map<string, Set<string>>();

    const redis = {
      eval: vi.fn((_script: string, keys: string[], args: string[]) => {
        const tokenId = args[4] ?? '';
        return new Promise<string>((resolve) => {
          setTimeout(() => {
            for (const key of keys) {
              const set = sharedSets.get(key) ?? new Set<string>();
              set.add(tokenId);
              sharedSets.set(key, set);
            }
            resolve('ok');
          }, giglRedisProbeWindow.REDIS_CONSUME_TIMEOUT_MS);
        });
      }),
      zrem: vi.fn(async (key: string, member: string) => {
        sharedSets.get(key)?.delete(member);
        return 1;
      }),
    } as unknown as Redis;

    // `eval` registered its 2000ms timer BEFORE `withRedisDeadline` registered its 2000ms timer;
    // try one where `eval` resolves at 2000ms right AFTER `withRedisDeadline` fires in the same tick:
    let resolveInSameTick!: () => void;
    vi.mocked(redis.eval).mockImplementationOnce(
      (_script: string, keys: string[], args: string[]) => {
        const tokenId = args[4] ?? '';
        return new Promise<string>((resolve) => {
          resolveInSameTick = () => {
            for (const key of keys) {
              const set = sharedSets.get(key) ?? new Set<string>();
              set.add(tokenId);
              sharedSets.set(key, set);
            }
            resolve('ok');
          };
        });
      }
    );

    const attempt = giglRedisProbeWindow.tryConsumeAtomicMultiBucket({
      redis,
      merchantId: 'm-race',
      merchantLimit: 2,
      globalLimit: 4,
      windowMs: 600_000,
      now: Date.now(),
    });
    setTimeout(() => {
      resolveInSameTick();
    }, giglRedisProbeWindow.REDIS_CONSUME_TIMEOUT_MS);

    const rejected = expect(attempt).rejects.toThrow(/timeout/i);
    await vi.advanceTimersByTimeAsync(
      giglRedisProbeWindow.REDIS_CONSUME_TIMEOUT_MS
    );
    await rejected;

    expect(redis.zrem).toHaveBeenCalledTimes(2);
    expect(
      sharedSets.get('baci:gigl-schema-probe:merchant:m-race')?.size ?? 0
    ).toBe(0);
    expect(sharedSets.get('baci:gigl-schema-probe:global')?.size ?? 0).toBe(0);
  });
});
