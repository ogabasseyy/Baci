// @vitest-environment node
import { sourceDigest } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { digestBytes } from '@/lib/experience/manifest-digest';
import { buildPublicBootstrap } from '@/lib/experience/public-bootstrap';
import { buildValidSyntheticWorkerRelease } from '@/lib/experience/verify-worker-release.test-support';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import type { QualificationKind } from '../../experience-runner/local-oci-executor';
import { createIndependentBuildVerifier } from './build-verifier';

const merchantId = '9ae81659-c1a1-4caa-af43-da4eca14900a';
const actorUserId = '54001031-2679-4e94-a346-2ab8610682cf';
const connectionId = 'a633364a-037b-4269-ab9a-203835d8348c';
const jobId = '0f952f93-a779-4678-9aaf-b55c64664144';
const attemptNonce = '7eadbf79-2f9c-4da5-adef-9ec042eadaf3';
const hostOrigin = 'https://synthetic.mybaci.store';
const previewOrigin = 'https://builder.baci.test';

function createCandidate(javascript: string) {
  return {
    javascript,
    css: '',
    imports: [],
    digest: digestBytes(`${javascript}\0`),
  };
}

function fixture() {
  const manifest = parseExperienceManifest({
    format: 'baci.experience/v2',
    runtime: 'react-browser-sandbox/v1',
    sdkVersion: 'commerce-bridge/v1',
    entry: 'app.tsx',
    files: [{ path: 'app.tsx', content: 'export default () => null' }],
    packages: [],
    assets: [],
    routes: [{ path: '/', view: 'home' }],
    capabilities: [],
  });
  const bootstrap = buildPublicBootstrap(
    {
      epoch: 1,
      routeId: 'home',
      canonicalPath: '/',
      params: {},
      publicDataRevision: 'synthetic',
    },
    { products: [], revision: 'synthetic' },
    []
  );
  const job = {
    id: jobId,
    artifact_id: 'synthetic-source',
    source_digest: sourceDigest(manifest),
    attempt_nonce: attemptNonce,
    status: 'running',
    expires_at: new Date(Date.now() + 60000).toISOString(),
    lease_expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const loadJob = vi.fn(() => job);
  const grant = vi.fn(async () => ({ data: true, error: null }));
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: { id: actorUserId } },
        error: null,
      }),
    },
    rpc: grant,
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        async maybeSingle() {
          const results: Record<string, () => unknown> = {
            merchants: () => ({ slug: 'synthetic' }),
            experience_jobs: loadJob,
            experience_artifacts: () => ({ manifest }),
          };
          return { data: results[table]?.(), error: null };
        },
      };
      return query;
    },
  };
  const candidate = {
    ...createCandidate('export const client = true;'),
    hostOrigin,
  };
  const renderer = createCandidate('export const renderer = true;');
  const worker = buildValidSyntheticWorkerRelease();
  const receipt = {
    merchantId,
    jobId,
    attemptNonce,
    buildDigest: candidate.digest,
    receiptDigest: 'a'.repeat(64),
    hostOrigin,
    workerBuildDigest: worker.buildDigest,
  };
  const outputs: Partial<Record<QualificationKind, unknown>> = {
    'prerender-build': { client: candidate, renderer },
    prerender: { format: 'baci-prerender/v1', html: '<main>Synthetic</main>' },
    capture: {
      captures: [390, 1440].map((width) => ({
        width,
        status: 'passed',
        buildDigest: candidate.digest,
        screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64'),
      })),
    },
    'storefront-worker-build': worker,
  };
  const execute = vi.fn(async (kind: QualificationKind, _payload: unknown) => ({
    output: outputs[kind],
    wallMs: 1,
    jobId: `synthetic-${kind}`,
  }));
  const record = vi.fn(async (_receipt: typeof receipt) => undefined);
  const verify = createIndependentBuildVerifier({
    execute,
    bootstrap: async () => bootstrap,
    canonicalBase: (slug) => `https://${slug}.mybaci.store`,
    previewOrigin,
    executionOrigin: 'https://output.runtime.test',
    record,
  });
  return {
    run: (input = receipt) =>
      verify(
        {
          merchantId,
          supabase: client as unknown as SupabaseClient,
          identity: {
            actorUserId,
            connectionId,
            grantVersion: 3,
            scopes: new Set(['storefront.write']),
            allowedMerchantIds: [merchantId],
            allowCreateStore: false,
          },
        },
        input
      ),
    receipt,
    execute,
    record,
    loadJob,
    job,
    grant,
    outputs,
  };
}

it('records the exact receipt only after the browser matrix, Worker replay and owner recheck', async () => {
  const f = fixture();
  await f.run();

  const captures = f.execute.mock.calls
    .filter(([kind]) => kind === 'capture')
    .map(([, payload]) => payload);
  expect(captures).toEqual(
    [hostOrigin, previewOrigin].flatMap((origin) =>
      ['chromium', 'firefox', 'webkit'].map((engine) =>
        expect.objectContaining({
          hostOrigin: origin,
          engine,
          width: 390,
          verificationOnly: true,
          pairWidths: true,
        })
      )
    )
  );
  expect(f.execute.mock.calls.map(([kind]) => kind)).toEqual([
    'prerender-build',
    'prerender-build',
    'prerender',
    ...Array(6).fill('capture'),
    'storefront-worker-build',
    'storefront-worker-build',
  ]);
  expect(f.grant).toHaveBeenCalledTimes(2);
  expect(f.grant).toHaveBeenLastCalledWith('experience_require_owner', {
    p_merchant: merchantId,
    p_connection: connectionId,
    p_version: 3,
  });
  expect(f.loadJob).toHaveBeenCalledTimes(2);
  expect(f.record).toHaveBeenCalledExactlyOnceWith(f.receipt);
  expect(f.record.mock.invocationCallOrder[0]).toBeGreaterThan(
    Math.max(
      ...f.execute.mock.invocationCallOrder,
      ...f.grant.mock.invocationCallOrder,
      ...f.loadJob.mock.invocationCallOrder
    )
  );
});

it.each([
  'buildDigest',
  'workerBuildDigest',
] as const)('refuses to record a mismatched %s', async (field) => {
  const f = fixture();
  await expect(
    f.run({ ...f.receipt, [field]: 'b'.repeat(64) })
  ).rejects.toThrow('BUILD_FAILED');
  expect(f.record).not.toHaveBeenCalled();
});

it('refuses to record if the attempt changes while qualifying the build', async () => {
  const f = fixture();
  f.loadJob.mockReturnValueOnce(f.job).mockReturnValueOnce({
    ...f.job,
    attempt_nonce: '3c7adbca-cfe9-45cd-89f0-33b18985db48',
  });

  await expect(f.run()).rejects.toThrow('BUILD_FAILED');
  expect(f.loadJob).toHaveBeenCalledTimes(2);
  expect(f.record).not.toHaveBeenCalled();
});

it('refuses to record after the durable attempt lease expires', async () => {
  const f = fixture();
  f.loadJob.mockReturnValueOnce(f.job).mockReturnValueOnce({
    ...f.job,
    lease_expires_at: new Date(Date.now() - 1000).toISOString(),
  });

  await expect(f.run()).rejects.toThrow('BUILD_FAILED');
  expect(f.execute).toHaveBeenCalledTimes(11);
  expect(f.record).not.toHaveBeenCalled();
});

it('refuses to record if the grant is revoked while qualifying the build', async () => {
  const f = fixture();
  f.grant
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: false, error: null });

  await expect(f.run()).rejects.toThrow('NOT_FOUND');
  expect(f.grant).toHaveBeenCalledTimes(2);
  expect(f.record).not.toHaveBeenCalled();
});

it('refuses to record when a required browser qualification fails', async () => {
  const f = fixture();
  f.outputs.capture = { status: 'failed' };

  await expect(f.run()).rejects.toThrow('BUILD_FAILED');
  expect(f.execute.mock.calls.at(-1)?.[0]).toBe('capture');
  expect(f.record).not.toHaveBeenCalled();
});
