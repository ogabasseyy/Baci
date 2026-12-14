import { describe, expect, it, vi } from 'vitest';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';
import { runGiglBenchmarkDiscovery } from './run-gigl-benchmark-discovery';

describe('runGiglBenchmarkDiscovery', () => {
  it('deduplicates concurrent callers sharing a benchmarkKey and queues distinct keys beyond 2 without dropping results', async () => {
    const runnerCalls: string[] = [];
    const makeRunner = (key: string, value: number) =>
      vi.fn(
        () =>
          new Promise<number>((resolve) => {
            runnerCalls.push(key);
            setTimeout(() => resolve(value), 15);
          })
      );

    const r1 = makeRunner('k1', 6100);
    const r1Dup = makeRunner('k1', 6100);
    const r2 = makeRunner('k2', 6200);
    const r3 = makeRunner('k3', 6300);

    const results = await Promise.all([
      runGiglBenchmarkDiscovery('k1', undefined, r1),
      runGiglBenchmarkDiscovery('k1', undefined, r1Dup),
      runGiglBenchmarkDiscovery('k2', undefined, r2),
      runGiglBenchmarkDiscovery('k3', undefined, r3),
    ]);

    expect(results).toEqual([6100, 6100, 6200, 6300]);
    expect(r1).toHaveBeenCalledTimes(1);
    expect(r1Dup).not.toHaveBeenCalled();
    expect(runnerCalls).toEqual(['k1', 'k2', 'k3']);
  });

  it('dequeues aborted queued discovery waiters cleanly without starving subsequent keys', async () => {
    let release1!: () => void;
    let release2!: () => void;
    const p1 = runGiglBenchmarkDiscovery(
      'hold-1',
      undefined,
      () =>
        new Promise<string>((resolve) => {
          release1 = () => resolve('ok-1');
        })
    );
    const p2 = runGiglBenchmarkDiscovery(
      'hold-2',
      undefined,
      () =>
        new Promise<string>((resolve) => {
          release2 = () => resolve('ok-2');
        })
    );

    const abortThird = new AbortController();
    const p3 = runGiglBenchmarkDiscovery(
      'aborted-3',
      abortThird.signal,
      async () => 'never'
    );
    abortThird.abort();
    await expect(p3).rejects.toBeInstanceOf(GiglBenchmarkTimeoutAbortError);

    const p4 = runGiglBenchmarkDiscovery(
      'live-4',
      undefined,
      async () => 'ok-4'
    );
    release1();
    await expect(p4).resolves.toBe('ok-4');
    release2();
    await expect(Promise.all([p1, p2])).resolves.toEqual(['ok-1', 'ok-2']);
  });
});
