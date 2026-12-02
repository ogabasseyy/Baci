import { describe, expect, it, vi } from 'vitest';
import { createRunnerExecutor, createRunnerHandler } from './runner-transport';

const key = new Uint8Array(32).fill(9);
const toolchainDigest = 'd'.repeat(64);
const endpoint = 'https://runner.baci-test.net/v1/execute';
const now = () => 200000;

describe('runner-transport storefront-worker-build response budget', () => {
  it('admits >16 MiB signed outputs for storefront-worker-build while keeping 16 MiB cap on compile', async () => {
    const largeReleaseBlob = 'w'.repeat(18 * 1024 * 1024);
    const execute = vi.fn(async () => ({
      output: { workerCode: largeReleaseBlob },
      wallMs: 12,
      jobId: 'worker-build-job-1',
    }));
    const handler = createRunnerHandler({ key, toolchainDigest, now, execute });
    const run = createRunnerExecutor({
      endpoint,
      key,
      toolchainDigest,
      now,
      fetch: (url, init) => handler(new Request(url, init)),
    });

    const workerResult = await run('storefront-worker-build', {
      merchantSlug: 'orbit',
    });
    expect(
      (workerResult.output as { workerCode?: string }).workerCode?.length
    ).toBe(largeReleaseBlob.length);

    await expect(
      run('compile', { source: 'export default 1' })
    ).rejects.toThrow('RUNNER_UNAVAILABLE');
  });
});
