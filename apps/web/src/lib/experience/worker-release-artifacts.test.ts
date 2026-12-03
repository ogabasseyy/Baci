import { describe, expect, it } from 'vitest';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

describe('worker-release-artifacts', () => {
  it('retains and reads zero-binding Worker releases scoped strictly to merchantId and buildId', () => {
    const store = createWorkerReleaseArtifacts();
    const release = buildValidSyntheticWorkerRelease('v1');
    store.retain({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: release.sourceDigest,
      release,
    });

    const loaded = store.read({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: release.sourceDigest,
    });
    expect(loaded.bindings).toEqual([]);
    expect(loaded.workerCode).toContain('fetch');

    expect(() =>
      store.read({
        merchantId: 'merchant-b',
        buildId: 'build-1',
        buildDigest: 'c'.repeat(64),
        sourceDigest: release.sourceDigest,
      })
    ).toThrow('OUTPUT_NOT_RETAINED');
  });

  it('rejects non-zero bindings, unvetted CSP origins, and sourceDigest mismatches', () => {
    const base = buildValidSyntheticWorkerRelease('v2');
    expect(() =>
      verifyCompiledWorkerRelease({ ...base, bindings: ['KV'] })
    ).toThrow('BUILD_FAILED');

    expect(() =>
      verifyCompiledWorkerRelease({
        ...base,
        cspGovernance: {
          allowlist: {
            scriptOrigins: ['https://evil.example'],
            connectOrigins: [],
            imgOrigins: [],
          },
          vettedOrigins: [],
          unvettedOrigins: ['https://evil.example'],
          unvettedByDirective: {
            scriptOrigins: ['https://evil.example'],
            connectOrigins: [],
            imgOrigins: [],
          },
        },
      })
    ).toThrow('BUILD_FAILED');

    const store = createWorkerReleaseArtifacts();
    store.retain({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: base.sourceDigest,
      release: base,
    });
    expect(() =>
      store.retain({
        merchantId: 'merchant-a',
        buildId: 'build-1',
        buildDigest: 'c'.repeat(64),
        sourceDigest: 'd'.repeat(64),
        release: base,
      })
    ).toThrow('BUILD_FAILED');
  });
});
