// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import { createWorkerPreviewSessionRegistry } from './worker-preview-session-registry';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

describe('worker-preview-session-registry concurrency', () => {
  it('deduplicates concurrent issueSession startups per build key and closes in-flight replacements on closeAll', async () => {
    const artifacts = createWorkerReleaseArtifacts();
    const release = buildValidSyntheticWorkerRelease('concurrent-v1');
    const binding = {
      merchantId: '11111111-1111-4111-8111-111111111111',
      buildId: 'build-concurrent',
      buildDigest: 'c'.repeat(64),
      sourceDigest: release.sourceDigest,
    };
    artifacts.retain({ ...binding, release });

    let readCount = 0;
    const spiedArtifacts = {
      retain: artifacts.retain,
      read(input: Parameters<typeof artifacts.read>[0]) {
        readCount += 1;
        return artifacts.read(input);
      },
    };

    const registry = createWorkerPreviewSessionRegistry({
      workerArtifacts: spiedArtifacts,
      anonClient: {
        rpc: vi.fn(async () => ({
          data: {
            merchantId: binding.merchantId,
            generation: 1,
            availabilityGeneration: 1,
            categoryExists: true,
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          },
          error: null,
        })),
      } as never,
    });

    const req = {
      ...binding,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
    };

    const [s1, s2, s3] = await Promise.all([
      registry.issueSession(req),
      registry.issueSession(req),
      registry.issueSession(req),
    ]);
    expect(s1).toBe(s2);
    expect(s2).toBe(s3);
    expect(readCount).toBe(1);

    // Dispose the active harness, then race two replacement issueSession calls
    await s1.harness.close();
    expect(s1.harness.isDisposed()).toBe(true);

    const [r1, r2] = await Promise.all([
      registry.issueSession(req),
      registry.issueSession(req),
    ]);
    expect(r1).toBe(r2);
    expect(r1.harness).not.toBe(s1.harness);
    expect(readCount).toBe(2);

    // Calling closeAll() while a fresh build is starting closes the new harness without leaking
    const binding2 = { ...binding, buildId: 'build-closing-mid-flight' };
    artifacts.retain({ ...binding2, release });
    const midFlight = registry.issueSession({
      ...binding2,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
    });
    const settledClose = registry.closeAll();
    await expect(midFlight).rejects.toThrow(
      'Preview session registry is closed'
    );
    await settledClose;
    expect(r1.harness.isDisposed()).toBe(true);
  });

  it('evicts oldest per-merchant and idle sessions and disposes their workerd harnesses', async () => {
    const artifacts = createWorkerReleaseArtifacts();
    const release = buildValidSyntheticWorkerRelease('evict-v1');
    const merchantId = '11111111-1111-4111-8111-111111111111';
    for (const id of ['b1', 'b2', 'b3']) {
      artifacts.retain({
        merchantId,
        buildId: id,
        buildDigest: 'd'.repeat(64),
        sourceDigest: release.sourceDigest,
        release,
      });
    }
    let clock = 1_000;
    const registry = createWorkerPreviewSessionRegistry({
      workerArtifacts: artifacts,
      anonClient: { rpc: vi.fn() } as never,
      idleTtlMs: 5_000,
      maxSessionsPerMerchant: 2,
      now: () => clock,
    });
    const baseReq = {
      merchantId,
      buildDigest: 'd'.repeat(64),
      sourceDigest: release.sourceDigest,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
    };
    const s1 = await registry.issueSession({ ...baseReq, buildId: 'b1' });
    clock = 2_000;
    const s2 = await registry.issueSession({ ...baseReq, buildId: 'b2' });
    expect(s1.harness.isDisposed()).toBe(false);
    expect(s2.harness.isDisposed()).toBe(false);

    // Touch b1 so b2 is LRU, then issuing b3 evicts & disposes b2
    clock = 3_000;
    const lookup = { ...baseReq, buildId: 'b1' };
    expect(registry.getSession(lookup)).toBe(s1);
    for (const identity of [
      { merchantId: 'other-merchant' },
      { merchantSlug: 'other-slug' },
      { ownerUserId: 'other-owner' },
      { buildDigest: 'e'.repeat(64) },
      { sourceDigest: 'f'.repeat(64) },
    ]) {
      expect(registry.getSession({ ...lookup, ...identity })).toBeUndefined();
    }
    clock = 4_000;
    const s3 = await registry.issueSession({ ...baseReq, buildId: 'b3' });
    expect(s2.harness.isDisposed()).toBe(true);
    expect(s1.harness.isDisposed()).toBe(false);
    expect(s3.harness.isDisposed()).toBe(false);

    // Advance past idleTtlMs -> both s1 and s3 expire and dispose
    clock = 10_000;
    expect(registry.getSession(lookup)).toBeUndefined();
    expect(s1.harness.isDisposed()).toBe(true);
    expect(s3.harness.isDisposed()).toBe(true);
    await registry.closeAll();
  });
});
