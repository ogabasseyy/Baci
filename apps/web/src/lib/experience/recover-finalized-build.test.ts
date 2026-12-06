// @vitest-environment node
import { sourceDigest } from '@baci/shared/experience';
import { expect, it, vi } from 'vitest';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import type { ExperienceContext } from './authorization';
import { digestBytes } from './manifest-digest';
import { recoverFinalizedBuild } from './recover-finalized-build';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

const hostOrigin = 'http://127.0.0.1:4100';
const candidate = (javascript = 'export{}') => ({
  javascript,
  css: '',
  imports: [],
  hostOrigin,
  digest: digestBytes(`${javascript}\0`),
});
function fixture(workerBuildDigest?: string | null) {
  const manifest = parseExperienceManifest({
    format: 'baci.experience/v2',
    runtime: 'react-browser-sandbox/v1',
    sdkVersion: 'commerce-bridge/v1',
    entry: 'app.tsx',
    files: [{ path: 'app.tsx', content: 'export default()=>null' }],
    packages: [],
    assets: [],
    routes: [{ path: '/', view: 'home' }],
    capabilities: [],
  });
  const job = {
    id: 'job',
    artifact_id: 'source',
    attempt_nonce: 'attempt',
    source_digest: sourceDigest(manifest),
    status: 'finalized',
    expires_at: '2099-01-01T00:00:00.000Z',
  };
  const rpc = vi.fn(async (_name: string) => ({ data: true, error: null }));
  const ctx: ExperienceContext = {
    merchantId: 'merchant',
    actorUserId: 'owner',
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }),
      },
      rpc,
      from: (table: string) => {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({
            error: null,
            data:
              table === 'experience_builds'
                ? {
                    id: 'build',
                    build_digest: candidate().digest,
                    host_origin: hostOrigin,
                  }
                : table === 'experience_jobs'
                  ? job
                  : table === 'experience_evidence'
                    ? workerBuildDigest === undefined
                      ? null
                      : { worker_build_digest: workerBuildDigest }
                    : { manifest },
          }),
        };
        return query;
      },
    } as never,
  };
  const execute = vi.fn(async () => ({
    jobId: 'synthetic',
    wallMs: 1,
    output: { client: candidate(), renderer: candidate() },
  }));
  const read = vi.fn<() => ReturnType<typeof candidate>>(() => {
    throw Error('OUTPUT_NOT_RETAINED');
  });
  const retain = vi.fn();
  const deps = { hostOrigin, execute, artifacts: { read, retain } };
  return { ctx, job, rpc, execute, read, retain, deps };
}
it('repairs only an exact finalized source/client binding, without database writes', async () => {
  const f = fixture();
  expect(await recoverFinalizedBuild(f.ctx, f.job, f.deps)).toMatchObject({
    buildId: 'build',
    buildDigest: candidate().digest,
  });
  expect(f.execute).toHaveBeenCalledTimes(2);
  expect(f.retain).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: 'merchant',
      buildId: 'build',
      sourceDigest: f.job.source_digest,
    })
  );
  expect(
    f.rpc.mock.calls.every(([name]) => name === 'experience_require_owner')
  ).toBe(true);
});
it('rejects a source or independent compilation mismatch without retaining output', async () => {
  const f = fixture();
  f.job.source_digest = '0'.repeat(64);
  await expect(recoverFinalizedBuild(f.ctx, f.job, f.deps)).rejects.toThrow(
    'BUILD_FAILED'
  );
  expect(f.execute).not.toHaveBeenCalled();
  const g = fixture();
  g.execute.mockResolvedValueOnce({
    jobId: 'bad',
    wallMs: 1,
    output: {
      client: candidate('export const changed=1'),
      renderer: candidate(),
    },
  });
  await expect(recoverFinalizedBuild(g.ctx, g.job, g.deps)).rejects.toThrow(
    'BUILD_FAILED'
  );
  expect(g.retain).not.toHaveBeenCalled();
});
it('does not overwrite corrupted companions or execute expired recovery jobs', async () => {
  const f = fixture();
  f.read.mockImplementationOnce(() => {
    throw Error('BUILD_FAILED');
  });
  await expect(recoverFinalizedBuild(f.ctx, f.job, f.deps)).rejects.toThrow(
    'BUILD_FAILED'
  );
  expect(f.execute).not.toHaveBeenCalled();
  const g = fixture();
  g.job.expires_at = '2000-01-01T00:00:00.000Z';
  await expect(recoverFinalizedBuild(g.ctx, g.job, g.deps)).rejects.toThrow(
    'BUILD_FAILED'
  );
  expect(g.execute).not.toHaveBeenCalled();
  expect(g.retain).not.toHaveBeenCalled();
});
it('recovers a missing or evicted Worker release only when its digest matches the finalized Worker digest', async () => {
  const workerRelease = buildValidSyntheticWorkerRelease('recovered-worker');
  const f = fixture(workerRelease.buildDigest);
  const workerArtifacts = createWorkerReleaseArtifacts();
  const execute = vi.fn(async (kind: string) => ({
    jobId: `job-${kind}`,
    wallMs: 1,
    output:
      kind === 'storefront-worker-build'
        ? workerRelease
        : { client: candidate(), renderer: candidate() },
  }));
  const res = await recoverFinalizedBuild(f.ctx, f.job, {
    hostOrigin,
    execute: execute as never,
    workerCompiler: {
      merchantSlug: 'orbit-gadgets',
      artifacts: workerArtifacts,
    },
  });
  expect(res.buildId).toBe('build');
  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenNthCalledWith(
    1,
    'storefront-worker-build',
    expect.objectContaining({ merchantSlug: 'orbit-gadgets' })
  );
  expect(
    (execute.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
  ).not.toHaveProperty('hostOrigin');
  const retained = workerArtifacts.read({
    merchantId: 'merchant',
    buildId: 'build',
    buildDigest: candidate().digest,
    sourceDigest: f.job.source_digest,
  });
  expect(retained.buildDigest).toBe(workerRelease.buildDigest);
});

it('rejects Worker recovery when the finalized Worker digest is missing or drifted', async () => {
  const driftedRelease = buildValidSyntheticWorkerRelease('drifted-worker');
  const originalRelease = buildValidSyntheticWorkerRelease('original-worker');
  const mismatched = fixture(originalRelease.buildDigest);
  const mismatchedArtifacts = createWorkerReleaseArtifacts();
  const driftedExecute = vi.fn(async () => ({
    jobId: 'job-drifted',
    wallMs: 1,
    output: driftedRelease,
  }));
  await expect(
    recoverFinalizedBuild(mismatched.ctx, mismatched.job, {
      hostOrigin,
      execute: driftedExecute as never,
      workerCompiler: {
        merchantSlug: 'renamed-slug',
        artifacts: mismatchedArtifacts,
      },
    })
  ).rejects.toThrow('BUILD_FAILED');
  expect(() =>
    mismatchedArtifacts.read({
      merchantId: 'merchant',
      buildId: 'build',
      buildDigest: candidate().digest,
      sourceDigest: mismatched.job.source_digest,
    })
  ).toThrow('OUTPUT_NOT_RETAINED');

  const missingEvidence = fixture(undefined);
  const missingArtifacts = createWorkerReleaseArtifacts();
  await expect(
    recoverFinalizedBuild(missingEvidence.ctx, missingEvidence.job, {
      hostOrigin,
      execute: driftedExecute as never,
      workerCompiler: {
        merchantSlug: 'orbit-gadgets',
        artifacts: missingArtifacts,
      },
    })
  ).rejects.toThrow('BUILD_FAILED');

  const malformedDigest = fixture('not-a-sha256');
  await expect(
    recoverFinalizedBuild(malformedDigest.ctx, malformedDigest.job, {
      hostOrigin,
      execute: driftedExecute as never,
      workerCompiler: {
        merchantSlug: 'orbit-gadgets',
        artifacts: missingArtifacts,
      },
    })
  ).rejects.toThrow('BUILD_FAILED');
});

it('treats null worker_build_digest as a legacy prerender-only build without failing idempotent retries', async () => {
  const healthyLegacy = fixture(null);
  healthyLegacy.job.expires_at = '2000-01-01T00:00:00.000Z';
  healthyLegacy.read.mockImplementation(() => candidate());
  const workerArtifacts = createWorkerReleaseArtifacts();
  await expect(
    recoverFinalizedBuild(healthyLegacy.ctx, healthyLegacy.job, {
      hostOrigin,
      execute: healthyLegacy.execute as never,
      artifacts: { read: healthyLegacy.read, retain: healthyLegacy.retain },
      workerCompiler: {
        merchantSlug: 'orbit-gadgets',
        artifacts: workerArtifacts,
      },
    })
  ).resolves.toMatchObject({
    buildId: 'build',
    buildDigest: candidate().digest,
  });
  expect(healthyLegacy.execute).not.toHaveBeenCalled();

  const missingPrerenderLegacy = fixture(null);
  await expect(
    recoverFinalizedBuild(
      missingPrerenderLegacy.ctx,
      missingPrerenderLegacy.job,
      {
        hostOrigin,
        execute: missingPrerenderLegacy.execute as never,
        artifacts: {
          read: missingPrerenderLegacy.read,
          retain: missingPrerenderLegacy.retain,
        },
        workerCompiler: {
          merchantSlug: 'orbit-gadgets',
          artifacts: workerArtifacts,
        },
      }
    )
  ).resolves.toMatchObject({
    buildId: 'build',
    buildDigest: candidate().digest,
  });
  expect(missingPrerenderLegacy.execute).toHaveBeenCalledTimes(2);
  expect(
    missingPrerenderLegacy.execute.mock.calls.every(
      (call) => (call as unknown[])[0] === 'prerender-build'
    )
  ).toBe(true);
});
