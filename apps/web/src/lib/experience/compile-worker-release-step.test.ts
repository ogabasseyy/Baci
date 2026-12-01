import type { ExperienceManifest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { compileVerifiedWorkerCandidate } from './compile-worker-release-step';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

const SAMPLE_MANIFEST: ExperienceManifest = {
  format: 'baci.experience/v2',
  runtime: 'react-browser-sandbox/v1',
  sdkVersion: 'commerce-bridge/v1',
  entry: 'app.tsx',
  files: [
    { path: 'app.tsx', content: 'export default function A(){return null;}' },
  ],
  packages: [],
  routes: [{ path: '/', view: 'home' }],
  assets: [],
  capabilities: ['catalog.read'],
};

function validRelease(buildDigest: string) {
  return {
    buildDigest,
    sourceDigest: 'b'.repeat(64),
    workerCode:
      'export default { async fetch(){ return new Response("ok"); } };',
    clientCode: 'console.log("ok");',
    cssCode: '',
    assets: {
      clientAssetPath: '/_baci/assets/client.112233445566.js',
      cssAssetPath: '/_baci/assets/styles.aabbccddeeff.css',
    },
    metrics: {
      workerRawBytes: 50,
      workerGzipBytes: 40,
      clientRawBytes: 20,
      clientGzipBytes: 18,
      cssRawBytes: 0,
      cssGzipBytes: 0,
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
  };
}

describe('compile-worker-release-step', () => {
  it('verifies deterministic double-compilation inside storefront-worker-build and rejects digest drift', async () => {
    let callCount = 0;
    const execute = vi.fn(async () => ({
      output: validRelease('a'.repeat(64)),
      wallMs: 25,
      jobId: `job-${++callCount}`,
    }));
    const artifacts = createWorkerReleaseArtifacts();
    const res = await compileVerifiedWorkerCandidate(
      execute as never,
      SAMPLE_MANIFEST,
      { merchantSlug: 'orbit-gadgets', artifacts }
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenNthCalledWith(
      1,
      'storefront-worker-build',
      expect.objectContaining({ merchantSlug: 'orbit-gadgets' })
    );
    expect(res.release.buildDigest).toBe('a'.repeat(64));

    let driftCount = 0;
    const driftingExecute = vi.fn(async () => ({
      output: validRelease((++driftCount === 1 ? 'a' : 'c').repeat(64)),
      wallMs: 25,
      jobId: `drift-${driftCount}`,
    }));
    await expect(
      compileVerifiedWorkerCandidate(
        driftingExecute as never,
        SAMPLE_MANIFEST,
        { merchantSlug: 'orbit-gadgets', artifacts }
      )
    ).rejects.toThrow('BUILD_FAILED');
  });
});
