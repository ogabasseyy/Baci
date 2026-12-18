import type { ExperienceManifest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { compileVerifiedWorkerCandidate } from './compile-worker-release-step';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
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

describe('compile-worker-release-step', () => {
  it('verifies deterministic content-bound double-compilation and rejects digest or code drift', async () => {
    const releaseA = buildValidSyntheticWorkerRelease('orbit-a');
    let callCount = 0;
    const execute = vi.fn(async () => ({
      output: releaseA,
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
    expect(res.release.buildDigest).toBe(releaseA.buildDigest);

    const releaseB = buildValidSyntheticWorkerRelease('orbit-b');
    let driftCount = 0;
    const driftingExecute = vi.fn(async () => ({
      output: ++driftCount === 1 ? releaseA : releaseB,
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
