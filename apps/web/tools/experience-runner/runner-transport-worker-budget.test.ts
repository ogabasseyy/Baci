import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createRunnerExecutor, createRunnerHandler } from './runner-transport';

const key = new Uint8Array(32).fill(9);
const toolchainDigest = 'd'.repeat(64);
const endpoint = 'https://runner.baci-test.net/v1/execute';
const now = () => 200000;

describe('runner-transport storefront-worker-build input and response budgets', () => {
  it('admits >8 MiB signed inputs and >16 MiB signed outputs for storefront-worker-build while rejecting oversized compile or unsigned large requests', async () => {
    const largeInputSource = 's'.repeat(10 * 1024 * 1024);
    const largeReleaseBlob = 'w'.repeat(18 * 1024 * 1024);
    const execute = vi.fn(async (_kind: string, payload: unknown) => ({
      output: {
        workerCode: largeReleaseBlob,
        receivedLen: (payload as { source?: string })?.source?.length ?? 0,
      },
      wallMs: 12,
      jobId: 'worker-build-job-1',
    }));
    const capturedRequests: Request[] = [];
    const handler = createRunnerHandler({ key, toolchainDigest, now, execute });
    const run = createRunnerExecutor({
      endpoint,
      key,
      toolchainDigest,
      now,
      fetch: (url, init) => {
        const req = new Request(url, init);
        capturedRequests.push(req.clone());
        return handler(req);
      },
    });

    const workerResult = await run('storefront-worker-build', {
      merchantSlug: 'orbit',
      source: largeInputSource,
    });
    expect(workerResult.output).toMatchObject({
      receivedLen: largeInputSource.length,
    });
    expect(
      (workerResult.output as { workerCode?: string }).workerCode?.length
    ).toBe(largeReleaseBlob.length);

    // Replaying the signed >8 MiB preflight request is rejected before buffering
    const firstCaptured = capturedRequests[0];
    if (!firstCaptured) throw new Error('expected captured request');
    expect((await handler(firstCaptured)).status).toBe(409);

    // Forged preflight header is rejected 401 without buffering
    const forgedRes = await handler(
      new Request(endpoint, {
        method: 'POST',
        body: largeInputSource,
        headers: {
          'X-Baci-Runner-Worker-Input': `${'e'.repeat(64)}:260000:${'f'.repeat(64)}`,
        },
      })
    );
    expect(forgedRes.status).toBe(401);

    // Valid worker-input preflight header paired with a compile body is rejected 403
    const spoofNonce = 'b'.repeat(64);
    const spoofExp = 260000;
    const spoofBody = JSON.stringify({
      version: 1,
      lane: 'owner',
      nonce: spoofNonce,
      expiresAt: spoofExp,
      toolchainDigest,
      kind: 'compile',
      payload: { source: 'export default 1' },
    });
    const spoofPreflightSig = createHmac('sha256', key)
      .update(`worker-input\n${spoofNonce}:${spoofExp}:${toolchainDigest}`)
      .digest('hex');
    const spoofBodySig = createHmac('sha256', key)
      .update(`request\n${spoofBody}`)
      .digest('hex');
    const spoofRes = await handler(
      new Request(endpoint, {
        method: 'POST',
        body: spoofBody,
        headers: {
          'X-Baci-Runner-Worker-Input': `${spoofNonce}:${spoofExp}:${spoofPreflightSig}`,
          'X-Baci-Runner-Signature': spoofBodySig,
        },
      })
    );
    expect(spoofRes.status).toBe(403);

    // Compile stays capped at 8 MiB input and 16 MiB output
    await expect(run('compile', { source: largeInputSource })).rejects.toThrow(
      'RUNNER_MESSAGE_BUDGET'
    );
    await expect(
      run('compile', { source: 'export default 1' })
    ).rejects.toThrow('RUNNER_UNAVAILABLE');
  });
});
