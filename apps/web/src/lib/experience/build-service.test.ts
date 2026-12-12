import { expect, it } from 'vitest';
import { verifyCompiledCandidate } from './build-service';
import { digestBytes } from './manifest-digest';

it('rejects success flags, incorrect hashes and remote import graphs', () => {
  expect(() => verifyCompiledCandidate({ success: true })).toThrow(
    'BUILD_FAILED'
  );
  expect(() =>
    verifyCompiledCandidate({
      javascript: 'export{}',
      css: '',
      digest: 'a'.repeat(64),
      imports: ['https://evil.test/x'],
    })
  ).toThrow('BUILD_FAILED');
});
it('accepts the pinned workspace package graph without treating package metadata paths as host file reads', () => {
  const javascript = 'export{}';
  const css = '';
  const digest = digestBytes(`${javascript}\0${css}`);
  expect(
    verifyCompiledCandidate({
      javascript,
      css,
      digest,
      imports: [
        'workspace/packages/experience-sdk/src/channel.ts',
        'source:__baci_runtime__.tsx',
        'node_modules/react/index.js',
      ],
    })
  ).toMatchObject({ digest });
});

it('returns only the exact merchant and job build identifiers after finalization', async () => {
  const { readExperienceOperation } = await import('./build-service');
  const filters: string[][] = [];
  const ctx = {
    merchantId: 'store',
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
      rpc: async () => ({ data: true }),
      from: (table: string) => ({
        select() {
          return this;
        },
        eq(field: string, value: string) {
          filters.push([table, field, value]);
          return this;
        },
        maybeSingle: async () => ({
          data:
            table === 'experience_jobs'
              ? { id: 'job', status: 'finalized', expires_at: 'later' }
              : {
                  id: 'build',
                  build_digest: 'a'.repeat(64),
                  host_origin: 'https://example.test',
                },
        }),
      }),
    },
  };
  await expect(readExperienceOperation(ctx as never, 'job')).resolves.toEqual({
    id: 'job',
    status: 'finalized',
    expires_at: 'later',
    buildId: 'build',
    buildDigest: 'a'.repeat(64),
  });
  expect(filters).toContainEqual(['experience_builds', 'merchant_id', 'store']);
  expect(filters).toContainEqual(['experience_builds', 'job_id', 'job']);
});
