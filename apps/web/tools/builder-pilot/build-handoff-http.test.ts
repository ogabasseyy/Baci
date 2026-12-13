// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { CandidatePerformanceBudgetError } from '@/lib/experience/candidate-performance-budget';
import { claimPilotBuildLease } from '@/lib/experience/pilot-build-lease';
import { createExperienceToolDispatcher } from '@/lib/experience/tool-dispatcher';
import { isExperienceTool } from '@/schemas/experience-tools';
import { createBuilderPilotMcpHttpHandler } from '../../builder-mcp-server/pilot-http';
import { createPilotBuildHandoff } from './build-handoff';

const id = '11111111-1111-4111-8111-111111111111';
const identity = {
  actorUserId: id,
  connectionId: id,
  grantVersion: 1,
  scopes: new Set(['storefront.read', 'storefront.write'] as const),
  allowedMerchantIds: [id],
  allowCreateStore: false,
};

it.each([
  'success',
  'budget',
  'unknown',
])('returns the scoped %s outcome over MCP after request cleanup', async (outcome) => {
  const finish = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  let status = 'running';
  const client = {
    auth: { getUser: async () => ({ data: { user: { id } } }) },
    rpc: (name: string) =>
      name === 'experience_lease_pilot_build'
        ? { abortSignal: async () => ({ data: true }) }
        : Promise.resolve({ data: true }),
    from(table: string) {
      const rows: Record<string, unknown> = {
        merchants: { id, user_id: id },
        experience_jobs: { id, status, expires_at: 'later' },
        experience_builds: {
          id,
          build_digest: 'a'.repeat(64),
          host_origin: 'https://example.test',
        },
      };
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle: async () => ({ data: rows[table] }),
      };
    },
  };
  const builds = createPilotBuildHandoff(async (ctx, input) => {
    const lease = await claimPilotBuildLease(
      { ...ctx, actorUserId: id },
      {
        id: input.jobId,
        attempt_nonce: 'synthetic',
      }
    );
    await finish.promise;
    status = lease.signal.aborted ? 'failed' : 'finalized';
    await lease.stop();
    settled.resolve();
    if (outcome !== 'success') {
      status = 'failed';
      if (outcome === 'budget')
        throw new CandidatePerformanceBudgetError('javascript', 987654, 123456);
      throw Error('private runner detail');
    }
    return { buildId: id, buildDigest: 'a'.repeat(64) };
  });
  const execute = createExperienceToolDispatcher({
    resolveUserClient: async () => client as never,
    finalizeBuild: vi.fn(),
    preview: vi.fn(),
    startPilotBuild: builds.start,
    readPilotFailure: builds.readFailure,
  });
  const cleanup = Promise.withResolvers<void>();
  const handler = createBuilderPilotMcpHttpHandler({
    experience: { enabled: true },
    verifyAccessToken: vi.fn(),
    executeBuilderTool: async (_token, name, input, signal) => {
      if (!isExperienceTool(name)) throw Error('unexpected tool');
      signal?.addEventListener('abort', () => cleanup.resolve(), {
        once: true,
      });
      return execute(identity, name, input, signal);
    },
  });
  const server = createServer((req, res) => {
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('fixture');
    const call = async (name: string, extra = {}) => {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/builder/mcp`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: 'Bearer synthetic.outer.token',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name,
              arguments: { storefrontId: id, jobId: id, ...extra },
            },
          }),
        }
      );
      const body = await response.json();
      return body.result.structuredContent;
    };
    expect(
      await call('finalize_experience_build', { idempotencyKey: id })
    ).toEqual({
      status: 'ok',
      value: { status: 'running', jobId: id, poll: 'get_experience_operation' },
    });
    await cleanup.promise;
    expect(await call('get_experience_operation')).toMatchObject({
      value: { status: 'running' },
    });
    finish.resolve();
    await settled.promise;
    const response = await call('get_experience_operation');
    if (outcome !== 'success') {
      expect(response.value.failure).toEqual({
        status: 'error',
        error: 'Experience request unavailable.',
        ...(outcome === 'budget'
          ? { code: 'PERFORMANCE_BUDGET_EXCEEDED', resource: 'javascript' }
          : { code: 'UNAVAILABLE' }),
      });
      expect(builds.readFailure('other', id)).toBeUndefined();
      expect(builds.readFailure(id, 'other')).toBeUndefined();
      return;
    }
    expect(response).toMatchObject({
      status: 'ok',
      value: { status: 'finalized', buildId: id, buildDigest: 'a'.repeat(64) },
    });
  } finally {
    finish.resolve();
    await handler.close();
    await builds.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
