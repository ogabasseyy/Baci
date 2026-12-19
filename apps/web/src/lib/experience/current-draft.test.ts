// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createExperienceToolDispatcher } from './tool-dispatcher';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const digest = 'a'.repeat(64);
const head = {
  artifact_id: other,
  version: 3,
  experience_artifacts: {
    source_digest: digest,
    entry: 'app.tsx',
    routes: [{ path: '/', view: 'home' }],
  },
};
function fixture(row: unknown, status = 'finalized', failure = '') {
  const tables: Record<string, unknown> = {
    merchants: { id, user_id: id },
    experience_source_heads: row,
    experience_jobs: [{ id, status, created_at: '2026-12-01T00:00:00Z' }],
    experience_builds: { id: other },
  };
  const queries: Record<string, ReturnType<typeof vi.fn>> = {};
  const from = vi.fn((table: string) => {
    const eq = vi.fn().mockReturnThis();
    queries[table] = eq;
    return {
      select: vi.fn().mockReturnThis(),
      eq,
      order: vi.fn().mockReturnThis(),
      limit: async () => ({
        data: tables[table],
        error: table === failure ? {} : null,
      }),
      maybeSingle: async () => ({
        data: tables[table],
        error: table === failure ? { code: 'offline' } : null,
      }),
    };
  });
  const client = {
    from,
    auth: { getUser: async () => ({ data: { user: { id } } }) },
    rpc: async () => ({ data: true }),
  };
  const dispatch = createExperienceToolDispatcher({
    resolveUserClient: async () => client as never,
    preview: vi.fn(),
    finalizeBuild: vi.fn(),
  });
  return {
    tables,
    queries,
    from,
    call: (storefrontId = id) =>
      dispatch(
        {
          actorUserId: id,
          connectionId: id,
          grantVersion: 1,
          scopes: new Set(['storefront.read']),
          allowedMerchantIds: [id],
          allowCreateStore: false,
        },
        'get_experience_capabilities',
        { storefrontId }
      ),
  };
}
it('resumes the owner head with entry, guard, routes and matching build', async () => {
  const f = fixture(head);
  expect(await f.call()).toMatchObject({
    status: 'ok',
    value: {
      currentDraft: {
        artifactId: other,
        version: 3,
        baseDigest: digest,
        entry: 'app.tsx',
        routes: [{ path: '/', view: 'home' }],
        latestJob: { jobId: id, status: 'finalized', buildId: other },
      },
    },
  });
  for (const table of [
    'experience_source_heads',
    'experience_jobs',
    'experience_builds',
  ])
    expect(f.queries[table]).toHaveBeenCalledWith('merchant_id', id);
  expect(f.queries.experience_jobs).toHaveBeenCalledWith('artifact_id', other);
  expect(f.queries.experience_builds).toHaveBeenCalledWith('job_id', id);
});
it('resumes in-flight work without pointing at a previous build', async () => {
  const f = fixture(head, 'running');
  expect(await f.call()).toMatchObject({
    value: { currentDraft: { latestJob: { jobId: id, status: 'running' } } },
  });
  expect(f.queries.experience_builds).toBeUndefined();
});
it('distinguishes empty, malformed and unauthorized drafts', async () => {
  expect(await fixture(null).call()).toMatchObject({
    value: { currentDraft: null },
  });
  expect(await fixture({ ...head, version: 0 }).call()).toMatchObject({
    status: 'error',
  });
  const f = fixture(head);
  expect(await f.call(other)).toMatchObject({ code: 'NOT_FOUND' });
  expect(f.from).not.toHaveBeenCalled();
});

it('retains the draft when optional job metadata is unknown or its build is missing', async () => {
  expect(await fixture(head, 'future-status').call()).toMatchObject({
    value: { currentDraft: { artifactId: other, latestJob: null } },
  });
  for (const row of [null, { id: 'malformed' }]) {
    const f = fixture(head);
    f.tables.experience_builds = row;
    expect(await f.call()).toMatchObject({
      value: {
        currentDraft: {
          artifactId: other,
          latestJob: { jobId: id, status: 'finalized', buildId: null },
        },
      },
    });
  }
});

it('reports lookup outages instead of claiming there is no build', async () => {
  for (const table of ['experience_jobs', 'experience_builds']) {
    expect(await fixture(head, 'finalized', table).call()).toMatchObject({
      status: 'error',
    });
  }
});

it('omits ambiguous job hints without hiding the current source', async () => {
  const f = fixture(head);
  const job = { id, status: 'finalized', created_at: '2026-12-01T00:00:00Z' };
  f.tables.experience_jobs = [job, { ...job, id: other }];
  expect(await f.call()).toMatchObject({
    value: { currentDraft: { artifactId: other, latestJob: null } },
  });
  expect(f.queries.experience_builds).toBeUndefined();
});

it('reports the actual manifest grants and packages without inventing cart access', async () => {
  const source = {
    ...head.experience_artifacts,
    capabilities: ['catalog.read'],
    packages: [{ name: '@baci/experience-sdk', versionRef: 'platform-pinned' }],
  };
  const f = fixture({ ...head, experience_artifacts: source });
  expect(await f.call()).toMatchObject({
    value: {
      currentDraft: {
        capabilities: source.capabilities,
        packages: source.packages,
      },
    },
  });
});
