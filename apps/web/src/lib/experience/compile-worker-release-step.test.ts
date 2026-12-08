// @vitest-environment node
import type { ExperienceManifest } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { compileVerifiedWorkerCandidate } from './compile-worker-release-step';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import { deployStorefrontWorkerToWfp } from './wfp-deployer';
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
  it('verifies deterministic content-bound double-compilation, threads merchantId into production builds, and rejects drift', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const actorUserId = '22222222-2222-4222-8222-222222222222';
    let callCount = 0;
    const realExecute = vi.fn(async (_kind: string, payload: unknown) => ({
      output: await compileExperienceWorkerRelease(payload as never),
      wallMs: 25,
      jobId: `job-${++callCount}`,
    }));
    const artifacts = createWorkerReleaseArtifacts();
    const res = await compileVerifiedWorkerCandidate(
      realExecute as never,
      SAMPLE_MANIFEST,
      { merchantSlug: 'orbit-gadgets', artifacts },
      { merchantId, requireUuid: true }
    );
    expect(realExecute).toHaveBeenCalledTimes(2);
    expect(realExecute).toHaveBeenNthCalledWith(
      1,
      'storefront-worker-build',
      expect.objectContaining({
        merchantId,
        merchantSlug: 'orbit-gadgets',
      })
    );
    const deployed = await deployStorefrontWorkerToWfp({
      accountId: '17f9bcc57406cccc35f867a0545fa5ed',
      environment: 'production',
      actorUserId,
      merchantId,
      merchantSlug: 'orbit-gadgets',
      release: res.release,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      supabase: {
        from: () => ({ insert: async () => ({ error: null }) }),
      } as never as SupabaseClient,
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      uploadReleaseAsset: async () => {},
    });
    expect(deployed.buildDigest).toBe(res.release.buildDigest);

    const releaseA = buildValidSyntheticWorkerRelease('orbit-a');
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
