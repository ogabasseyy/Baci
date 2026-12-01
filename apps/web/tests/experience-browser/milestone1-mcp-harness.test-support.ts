import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createBuilderBackendClient } from '../../builder-mcp-server/backend-client';
import { createBuilderMcpHttpHandler } from '../../builder-mcp-server/http';
import type { BuilderIdentity } from '../../src/lib/builder-connector/types';
import { createExperienceToolDispatcher } from '../../src/lib/experience/tool-dispatcher';
import { createExperienceGateway } from '../../src/lib/experience/tool-gateway';
import { createWorkerReleaseArtifacts } from '../../src/lib/experience/worker-release-artifacts';
import { parseExperienceManifest } from '../../src/schemas/experience-manifest';
import { compileExperienceWorkerRelease } from '../../tools/experience-runner/storefront-compiler-bridge';
import {
  ACTOR_A_ID,
  ACTOR_B_ID,
  CONNECTION_A_ID,
  CONNECTION_B_ID,
  createPortableRlsExperienceStore,
  MERCHANT_A_ID,
  MERCHANT_B_ID,
} from './milestone1-mcp-state.test-support';

export {
  createMemoryStorage,
  createPortableCartFetch,
  createPortableOrbitAnonClient,
} from './milestone1-mcp-fakes.test-support';

export async function startPortableMcpTestCluster() {
  const store = createPortableRlsExperienceStore();
  const workerArtifacts = createWorkerReleaseArtifacts();
  const previewTokens = new Map<string, string>();
  const scopes = new Set([
    'storefront.read',
    'storefront.write',
    'storefront.publish',
  ] as const);
  const mkId = (
    actorUserId: string,
    connectionId: string,
    mId: string
  ): BuilderIdentity => ({
    actorUserId,
    connectionId,
    grantVersion: 1,
    allowedMerchantIds: [mId],
    scopes,
    allowCreateStore: false,
  });
  const identities = new Map<string, BuilderIdentity>([
    ['token.merchant.a', mkId(ACTOR_A_ID, CONNECTION_A_ID, MERCHANT_A_ID)],
    ['token.merchant.b', mkId(ACTOR_B_ID, CONNECTION_B_ID, MERCHANT_B_ID)],
  ]);

  const dispatcher = createExperienceToolDispatcher({
    rendering: 'prerender-private',
    resolveUserClient: (identity) => Promise.resolve(store.clientFor(identity)),
    finalizeBuild: async (ctx, input) => {
      const job = store.jobs.get(input.jobId);
      const artifact = job ? store.artifacts.get(job.artifact_id) : undefined;
      if (!job || !artifact || job.merchant_id !== ctx.merchantId) {
        throw new Error('NOT_FOUND');
      }
      const release = await compileExperienceWorkerRelease({
        manifest: parseExperienceManifest(artifact.manifest),
        merchantSlug: 'orbit-gadgets',
        mode: 'full-code',
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
      });
      const buildId = randomUUID();
      job.status = 'finalized';
      store.builds.set(buildId, {
        id: buildId,
        merchant_id: ctx.merchantId,
        job_id: job.id,
        build_digest: release.buildDigest,
        host_origin: 'https://orbit-gadgets.mybaci.store',
      });
      workerArtifacts.retain({
        merchantId: ctx.merchantId,
        buildId,
        buildDigest: release.buildDigest,
        sourceDigest: job.source_digest,
        release,
      });
      return { buildId, buildDigest: release.buildDigest };
    },
    preview: (ctx, input) => {
      const build = store.builds.get(input.buildId);
      if (!build || build.merchant_id !== ctx.merchantId) {
        return Promise.reject(new Error('NOT_FOUND'));
      }
      const previewToken = `prv_${randomUUID().replace(/-/g, '')}`;
      previewTokens.set(input.buildId, previewToken);
      return Promise.resolve({
        evidenceId: randomUUID(),
        buildId: input.buildId,
        buildDigest: build.build_digest,
        previewUrl: `https://preview.baci.test/builder/experience/preview?merchant=${ctx.merchantId}&build=${input.buildId}&routeId=${encodeURIComponent(input.routeId)}&preview_token=${previewToken}`,
      });
    },
  });

  const gateway = createExperienceGateway({
    authenticate: (req) => {
      const token =
        req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
      const found = identities.get(token);
      return found
        ? Promise.resolve(found)
        : Promise.reject(new Error('UNAUTHORIZED'));
    },
    execute: dispatcher,
  });

  const mcpHandler = createBuilderMcpHttpHandler({
    experience: { enabled: true },
    verifyAccessToken: (token) =>
      identities.has(token)
        ? Promise.resolve()
        : Promise.reject(new Error('INVALID_TOKEN')),
    executeBuilderTool: createBuilderBackendClient({
      fetchImpl: (url, init) => {
        const parsedUrl = new URL(String(url));
        return gateway(
          new Request(parsedUrl.href, init),
          parsedUrl.pathname.split('/').at(-1) ?? ''
        );
      },
    }),
  });

  const mcpHttpServer = createServer(
    (req, res) => void mcpHandler.handle(req, res)
  );
  mcpHttpServer.listen(0, '127.0.0.1');
  await once(mcpHttpServer, 'listening');
  const addr = mcpHttpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('No MCP listener');
  const mcpEndpoint = `http://127.0.0.1:${addr.port}/builder/mcp`;

  return {
    mcpEndpoint,
    previewTokens,
    store,
    workerArtifacts,
    callMcpTool: async (
      bearerToken: string,
      name: string,
      args: Record<string, unknown>
    ) => {
      const res = await fetch(mcpEndpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bearerToken}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      if (res.status !== 200) throw new Error(`MCP HTTP ${res.status}`);
      const rpcBody = (await res.json()) as {
        result: { structuredContent: Record<string, unknown> };
      };
      return rpcBody.result.structuredContent;
    },
    close: async () => {
      await mcpHandler.close();
      mcpHttpServer.closeAllConnections();
      await new Promise<void>((resolve) =>
        mcpHttpServer.close(() => resolve())
      );
    },
  };
}
