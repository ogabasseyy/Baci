import { describe, expect, it } from 'vitest';
import {
  createWorkerReleaseArtifacts,
  verifyCompiledWorkerRelease,
} from './worker-release-artifacts';

function sampleRelease(overrides: Record<string, unknown> = {}) {
  return {
    buildDigest: 'a'.repeat(64),
    sourceDigest: 'b'.repeat(64),
    workerCode:
      'export default { async fetch(){ return new Response("ok"); } };',
    clientCode: 'console.log("hydrate");',
    cssCode: '.p-4{padding:1rem}',
    assets: {
      clientAssetPath: '/_baci/assets/client.112233445566.js',
      cssAssetPath: '/_baci/assets/styles.aabbccddeeff.css',
    },
    metrics: {
      workerRawBytes: 64,
      workerGzipBytes: 48,
      clientRawBytes: 24,
      clientGzipBytes: 20,
      cssRawBytes: 18,
      cssGzipBytes: 16,
    },
    bindings: [],
    cspGovernance: {
      allowlist: { scriptOrigins: [], connectOrigins: [], imgOrigins: [] },
      vettedOrigins: [],
      unvettedOrigins: [],
      unvettedByDirective: {
        scriptOrigins: [],
        connectOrigins: [],
        imgOrigins: [],
      },
    },
    ...overrides,
  };
}

describe('worker-release-artifacts', () => {
  it('retains and reads zero-binding Worker releases scoped strictly to merchantId and buildId', () => {
    const store = createWorkerReleaseArtifacts();
    const release = sampleRelease();
    store.retain({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: 'b'.repeat(64),
      release,
    });

    const loaded = store.read({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: 'b'.repeat(64),
    });
    expect(loaded.bindings).toEqual([]);
    expect(loaded.workerCode).toContain('fetch');

    expect(() =>
      store.read({
        merchantId: 'merchant-b',
        buildId: 'build-1',
        buildDigest: 'c'.repeat(64),
        sourceDigest: 'b'.repeat(64),
      })
    ).toThrow('OUTPUT_NOT_RETAINED');
  });

  it('rejects non-zero bindings, unvetted CSP origins, and sourceDigest mismatches', () => {
    expect(() =>
      verifyCompiledWorkerRelease(sampleRelease({ bindings: ['KV'] }))
    ).toThrow('BUILD_FAILED');

    expect(() =>
      verifyCompiledWorkerRelease(
        sampleRelease({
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
      )
    ).toThrow('BUILD_FAILED');

    const store = createWorkerReleaseArtifacts();
    store.retain({
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'c'.repeat(64),
      sourceDigest: 'b'.repeat(64),
      release: sampleRelease(),
    });
    expect(() =>
      store.retain({
        merchantId: 'merchant-a',
        buildId: 'build-1',
        buildDigest: 'c'.repeat(64),
        sourceDigest: 'd'.repeat(64),
        release: sampleRelease(),
      })
    ).toThrow('BUILD_FAILED');
  });
});
