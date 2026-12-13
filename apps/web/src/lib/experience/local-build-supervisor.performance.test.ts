import { expect, it, vi } from 'vitest';
import { supervisorTestFixture } from './local-build-supervisor.test-support';

const { f, validCandidate, deps, context, runExperienceBuild } =
  supervisorTestFixture;

it('accepts a small compiled candidate and reaches independent capture and finalization', async () => {
  const candidate = validCandidate();
  const execute = vi.fn(async (kind: string) => ({
    jobId: `${kind}-job`,
    output:
      kind === 'capture'
        ? {
            status: 'passed',
            buildDigest: candidate.digest,
            screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString(
              'base64'
            ),
          }
        : candidate,
  }));
  const inputDeps = deps(execute);
  inputDeps.transient.read = vi.fn(() => candidate);
  f.finalize.mockResolvedValueOnce({
    buildId: 'build',
    buildDigest: candidate.digest,
  });
  const result = await runExperienceBuild(
    context,
    { jobId: 'j', idempotencyKey: 'i' },
    inputDeps
  );
  expect(
    execute.mock.calls.filter(([kind]) => kind === 'capture')
  ).toHaveLength(6);
  expect(f.accept).toHaveBeenCalledOnce();
  expect(f.finalize).toHaveBeenCalledOnce();
  expect(result.buildDigest).toBe(candidate.digest);
});

it('records measured qualification evidence before accepting and retains it after finalization', async () => {
  const candidate = validCandidate();
  const order: string[] = [];
  const report = {
    format: 'baci.performance-lab/v1',
    buildDigest: candidate.digest,
    sourceDigest: f.job.source_digest,
    measuredAt: new Date().toISOString(),
    renderer: 'client',
    environment: 'local-synthetic',
    cwvQualified: false,
    releaseQualified: false,
    contaminated: false,
    browser: 'Chromium 140',
    samples: [],
  };
  const execute = vi.fn(async (kind: string) => ({
    jobId: `${kind}-job`,
    output:
      kind === 'capture'
        ? {
            status: 'passed',
            buildDigest: candidate.digest,
            screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString(
              'base64'
            ),
          }
        : candidate,
  }));
  const inputDeps = {
    ...deps(execute),
    performanceMeasurement: vi.fn(async () => {
      order.push('measure');
      return { status: 'measured' as const, report };
    }),
    performanceReports: {
      retain: vi.fn(() => order.push('retain')),
    },
  };
  inputDeps.transient.read = vi.fn(() => candidate);
  f.accept.mockImplementationOnce(async () => {
    order.push('accept');
    return 'transient';
  });
  f.finalize.mockImplementationOnce(async () => {
    order.push('finalize');
    return { buildId: 'build', buildDigest: candidate.digest };
  });

  const result = await runExperienceBuild(
    context,
    { jobId: 'j', idempotencyKey: 'i' },
    inputDeps as never
  );

  expect(order.indexOf('measure')).toBeLessThan(order.indexOf('accept'));
  expect(order.indexOf('finalize')).toBeLessThan(order.indexOf('retain'));
  expect(inputDeps.performanceReports.retain).toHaveBeenCalledWith(
    {
      merchantId: 'merchant',
      buildId: 'build',
      buildDigest: candidate.digest,
      sourceDigest: f.job.source_digest,
    },
    report
  );
  expect(result.performance).toEqual({
    status: 'measured',
    cwvQualified: false,
    releaseQualified: false,
  });
});

it('keeps functional finalization when report retention fails but does not claim retained measurement', async () => {
  const candidate = validCandidate();
  const execute = vi.fn(async (kind: string) => ({
    jobId: `${kind}-job`,
    output:
      kind === 'capture'
        ? {
            status: 'passed',
            buildDigest: candidate.digest,
            screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString(
              'base64'
            ),
          }
        : candidate,
  }));
  const inputDeps = {
    ...deps(execute),
    performanceMeasurement: vi.fn(async () => ({
      status: 'measured' as const,
      jobIds: ['performance-job'],
      report: {
        format: 'baci.performance-lab/v1',
        buildDigest: candidate.digest,
        sourceDigest: f.job.source_digest,
        measuredAt: new Date().toISOString(),
        renderer: 'client',
        environment: 'local-synthetic',
        cwvQualified: false,
        releaseQualified: false,
        contaminated: false,
        browser: 'Chromium 140',
        samples: [],
      },
    })),
    performanceReports: {
      retain: vi.fn(() => {
        throw Error('storage down');
      }),
    },
  };
  inputDeps.transient.read = vi.fn(() => candidate);
  const result = await runExperienceBuild(
    context,
    { jobId: 'j', idempotencyKey: 'i' },
    inputDeps as never
  );
  expect(f.finalize).toHaveBeenCalledOnce();
  expect(result.performance).toEqual({
    status: 'not-measured',
    cwvQualified: false,
    releaseQualified: false,
  });
});

it('rejects oversized prerender HTML before output acceptance or browser capture', async () => {
  const candidate = validCandidate();
  const execute = vi.fn(async (kind: string) => ({
    jobId: `${kind}-job`,
    output:
      kind === 'prerender-build'
        ? { client: candidate, renderer: candidate }
        : kind === 'prerender'
          ? {
              format: 'baci-prerender/v1',
              html: 'x'.repeat(128 * 1024 + 1),
            }
          : {},
  }));
  const inputDeps = {
    ...deps(execute),
    prerenderArtifacts: {
      retain: vi.fn(),
      read: vi.fn(() => candidate),
    },
  };
  await expect(
    runExperienceBuild(context, { jobId: 'j', idempotencyKey: 'i' }, inputDeps)
  ).rejects.toMatchObject({
    code: 'PERFORMANCE_BUDGET_EXCEEDED',
    resource: 'ssr-html',
  });
  expect(execute.mock.calls.map(([kind]) => kind)).toEqual([
    'prerender-build',
    'prerender-build',
    'prerender',
  ]);
  expect(f.accept).not.toHaveBeenCalled();
  expect(f.finalize).not.toHaveBeenCalled();
});
