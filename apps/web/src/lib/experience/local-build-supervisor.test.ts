import { expect, it, vi } from 'vitest';
import { supervisorTestFixture } from './local-build-supervisor.test-support';

const {
  f,
  hostOrigin,
  validCandidate,
  deps,
  context,
  runExperienceBuild,
  claimPilotBuildLease,
  createLocalPrerenderArtifacts,
  sourceDigest,
} = supervisorTestFixture;

it('requeues a busy pilot attempt without permanently failing its job', async () => {
  const controller = new AbortController();
  const stop = vi.fn(async () => controller.abort());
  vi.mocked(claimPilotBuildLease).mockResolvedValueOnce({
    signal: controller.signal,
    stop,
  });
  const pilot = vi.fn(async () => {
    throw Error('RUNNER_BUSY');
  });
  const inputDeps = { ...deps(pilot), executePilot: pilot };
  const rpc = (context as { supabase: { rpc: ReturnType<typeof vi.fn> } })
    .supabase.rpc;
  rpc.mockClear();
  await expect(
    runExperienceBuild(
      context,
      { jobId: 'j', idempotencyKey: 'i' },
      inputDeps as never
    )
  ).rejects.toThrow('BUILD_BUSY');
  expect(stop).toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith('experience_yield_pilot_build', {
    p_job: 'j',
    p_attempt: 'attempt',
  });
  expect(rpc).not.toHaveBeenCalledWith(
    'experience_fail_build',
    expect.anything()
  );
  expect(f.fail).not.toHaveBeenCalled();
});

it('recovers a missing renderer after finalization without creating a second build or repeating capture', async () => {
  const candidate = validCandidate();
  const execute = vi.fn(async (kind: string) => ({
    jobId: `${kind}-synthetic`,
    output:
      kind === 'prerender-build'
        ? { client: candidate, renderer: candidate }
        : kind === 'prerender'
          ? { format: 'baci-prerender/v1', html: '<h1>Synthetic</h1>' }
          : {
              status: 'passed',
              buildDigest: candidate.digest,
              screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString(
                'base64'
              ),
            },
  }));
  const storage = createLocalPrerenderArtifacts();
  const retain = vi.fn(storage.retain).mockImplementationOnce(() => {
    throw Error('SYNTHETIC_DISK_FAILURE');
  });
  const input = {
    ...deps(execute),
    prerenderArtifacts: { read: storage.read, retain },
  };
  const remove = vi.spyOn(input.transient, 'remove');
  f.finalize.mockImplementationOnce(async () => {
    f.job.status = 'finalized';
    f.existingBuild = {
      id: 'build',
      build_digest: candidate.digest,
      host_origin: hostOrigin,
    };
    return { buildId: 'build', buildDigest: candidate.digest };
  });
  await expect(
    runExperienceBuild(context, { jobId: 'j', idempotencyKey: 'i' }, input)
  ).rejects.toThrow('SYNTHETIC_DISK_FAILURE');
  expect(remove).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith('transient');
  const captures = execute.mock.calls.filter(
    ([kind]) => kind === 'capture'
  ).length;
  expect(captures).toBe(6);
  expect(f.job.status).toBe('finalized');
  await expect(
    runExperienceBuild(context, { jobId: 'j', idempotencyKey: 'i' }, input)
  ).resolves.toMatchObject({ buildId: 'build', buildDigest: candidate.digest });
  expect(f.finalize).toHaveBeenCalledOnce();
  expect(
    execute.mock.calls.filter(([kind]) => kind === 'capture')
  ).toHaveLength(captures);
  expect(
    storage.read({
      merchantId: 'merchant',
      buildId: 'build',
      buildDigest: candidate.digest,
      sourceDigest: f.job.source_digest,
    }).digest
  ).toBe(candidate.digest);
});

it('rejects a nonlocal build parent before owner access, execution or evidence writes', async () => {
  const execute = vi.fn();
  const recordVerifiedEvidence = vi.fn();
  await expect(
    runExperienceBuild({} as never, { jobId: 'j', idempotencyKey: 'i' }, {
      hostOrigin: 'https://external.invalid',
      execute,
      recordVerifiedEvidence,
    } as never)
  ).rejects.toThrow('Invalid local preview host');
  expect(execute).not.toHaveBeenCalled();
  expect(recordVerifiedEvidence).not.toHaveBeenCalled();
});

it('rejects oversized compiled JavaScript before output acceptance, capture, or finalization', async () => {
  const candidate = validCandidate('x'.repeat(256 * 1024 + 1));
  const execute = vi.fn(async (kind: string) => ({
    jobId: kind === 'compile' ? 'compile' : 'unexpected',
    output: kind === 'compile' ? candidate : {},
  }));
  const inputDeps = deps(execute);
  await expect(
    runExperienceBuild(context, { jobId: 'j', idempotencyKey: 'i' }, inputDeps)
  ).rejects.toMatchObject({
    code: 'PERFORMANCE_BUDGET_EXCEEDED',
    resource: 'javascript',
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(f.accept).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalledWith('capture', expect.anything());
  expect(f.finalize).not.toHaveBeenCalled();
  expect(f.fail).toHaveBeenCalledOnce();
});

it('measures decoded design asset bytes before accepting the candidate', async () => {
  const candidate = validCandidate();
  f.manifest.assets = [{ assetId: 'design-image', alt: 'Design image' }];
  f.assets = [
    {
      mime: 'image/png',
      bytesBase64: Buffer.alloc(256 * 1024 + 1, 1).toString('base64'),
    },
  ];
  f.job.source_digest = sourceDigest(f.manifest);
  const execute = vi.fn(async () => ({ jobId: 'compile', output: candidate }));
  await expect(
    runExperienceBuild(
      context,
      { jobId: 'j', idempotencyKey: 'i' },
      deps(execute)
    )
  ).rejects.toMatchObject({
    code: 'PERFORMANCE_BUDGET_EXCEEDED',
    resource: 'png-asset',
  });
  expect(execute).toHaveBeenCalledOnce();
  expect(f.accept).not.toHaveBeenCalled();
  expect(f.finalize).not.toHaveBeenCalled();
});
