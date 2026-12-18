import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { sourceDigest } from '@baci/shared/experience';
import { BUILDER_METADATA_URL } from '@/lib/builder-connector/resource';
import { createBuilderBackendClient } from '../../builder-mcp-server/backend-client';
import { createBuilderMcpHttpHandler } from '../../builder-mcp-server/http';
import type { BuilderIdentity } from '../../src/lib/builder-connector/types';
import { requireExperienceOwner } from '../../src/lib/experience/authorization';
import { createLocalExperienceRuntime } from '../../src/lib/experience/local-owner-runtime';
import type { createPreviewLaunch } from '../../src/lib/experience/preview-launch';
import { createPreviewVault } from '../../src/lib/experience/preview-service';
import { createExperienceToolDispatcher } from '../../src/lib/experience/tool-dispatcher';
import { createExperienceGateway } from '../../src/lib/experience/tool-gateway';
import { createWorkerPreviewSessionRegistry } from '../../src/lib/experience/worker-preview-launch';
import { createWorkerReleaseArtifacts } from '../../src/lib/experience/worker-release-artifacts';
import { parseExperienceManifest } from '../../src/schemas/experience-manifest';
import { createLocalPrerenderArtifacts } from '../../tools/experience-runner/prerender-artifacts';
import { compileExperienceWorkerRelease } from '../../tools/experience-runner/storefront-compiler-bridge';
import {
  createMemoryStorage,
  createPortableCartFetch,
  createPortableOrbitAnonClient,
} from './milestone1-mcp-fakes.test-support';
import {
  ACTOR_A_ID,
  ACTOR_B_ID,
  CONNECTION_A_ID,
  CONNECTION_B_ID,
  createPortableRlsExperienceStore,
  MERCHANT_A_ID,
  MERCHANT_B_ID,
  PRODUCT_ORBIT_ID,
  VARIANT_OBSIDIAN_ID,
  VARIANT_SILVER_ID,
} from './milestone1-mcp-state.test-support';

export {
  createMemoryStorage,
  createPortableCartFetch,
  createPortableOrbitAnonClient,
};

export async function startPortableMcpTestCluster() {
  const store = createPortableRlsExperienceStore();
  const workerArtifacts = createWorkerReleaseArtifacts();
  const anonClient = createPortableOrbitAnonClient();
  const previewRegistry = createWorkerPreviewSessionRegistry({
    workerArtifacts,
    anonClient,
  });
  const vault = createPreviewVault({
    now: Date.now,
    isActive: async () => true,
    origin: 'http://127.0.0.1:4100',
  });
  const ownerRuntime = createLocalExperienceRuntime(
    vault,
    'http://127.0.0.1:4100/orbit-gadgets',
    {
      artifacts: createLocalPrerenderArtifacts(),
      workerArtifacts,
      anonClient,
      merchantSlug: 'orbit-gadgets',
      bootstrap: async (_ctx, manifest, routeId) => ({
        merchantSlug: 'orbit-gadgets',
        currency: 'NGN',
        capabilities: manifest.capabilities,
        route: {
          epoch: 1,
          routeId,
          canonicalPath: routeId === 'product' ? '/products/orbit-pro-x' : '/',
          params: (routeId === 'product'
            ? { handle: 'orbit-pro-x' }
            : {}) as Record<string, string>,
          publicDataRevision: '1:1',
        },
        catalog: {
          revision: '1:1',
          products: [
            {
              id: PRODUCT_ORBIT_ID,
              slug: 'orbit-pro-x',
              name: 'Orbit Pro X',
              price: 890000,
              currency: 'NGN',
              image: null,
              variants: [
                {
                  id: VARIANT_SILVER_ID,
                  label: '128GB Silver',
                  price: 890000,
                  available: true,
                },
                {
                  id: VARIANT_OBSIDIAN_ID,
                  label: '256GB Obsidian',
                  price: 920000,
                  available: true,
                },
              ],
            },
          ],
        },
      }),
    }
  );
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
      const manifest = parseExperienceManifest(artifact.manifest);
      const release = await compileExperienceWorkerRelease({
        manifest,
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
        host_origin: 'http://127.0.0.1:4100',
      });
      workerArtifacts.retain({
        merchantId: ctx.merchantId,
        buildId,
        buildDigest: release.buildDigest,
        sourceDigest: sourceDigest(manifest),
        release,
      });
      return { buildId, buildDigest: release.buildDigest };
    },
    preview: async (ctx, input) => {
      const owner = await requireExperienceOwner(ctx);
      const build = store.builds.get(input.buildId);
      const job = build ? store.jobs.get(build.job_id) : undefined;
      if (!build || !job || build.merchant_id !== owner.merchantId) {
        throw new Error('NOT_FOUND');
      }
      const session = await previewRegistry.issueSession({
        merchantId: owner.merchantId,
        merchantSlug: 'orbit-gadgets',
        ownerUserId: owner.actorUserId,
        buildId: input.buildId,
        buildDigest: build.build_digest,
        sourceDigest: job.source_digest,
      });
      return {
        evidenceId: randomUUID(),
        buildId: input.buildId,
        buildDigest: build.build_digest,
        previewUrl: `http://127.0.0.1:4100/builder/experience/preview?merchant=${ctx.merchantId}&build=${input.buildId}&routeId=${encodeURIComponent(input.routeId)}&preview_token=${session.previewToken}`,
      };
    },
  });

  const gateway = createExperienceGateway({
    metadataUrl: BUILDER_METADATA_URL,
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
    ownerRuntime,
    previewRegistry,
    store,
    vault,
    openOwnerPreviewFromUrl: (
      bearerToken: string,
      rawPreviewUrl: string
    ): Promise<Awaited<ReturnType<typeof createPreviewLaunch>>> => {
      const identity = identities.get(bearerToken);
      if (!identity) return Promise.reject(new Error('UNAUTHORIZED'));
      const parsed = new URL(rawPreviewUrl);
      const merchantId = parsed.searchParams.get('merchant') ?? '';
      const buildId = parsed.searchParams.get('build') ?? '';
      const routeId = parsed.searchParams.get('routeId') ?? undefined;
      return ownerRuntime.createPreviewLaunch(
        {
          merchantId,
          supabase: store.clientFor(identity),
          requestOrigin: parsed.origin,
        },
        { buildId, ...(routeId ? { routeId } : {}) }
      ) as Promise<Awaited<ReturnType<typeof createPreviewLaunch>>>;
    },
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
      const body = (await res.json()) as {
        result: { structuredContent: Record<string, unknown> };
      };
      return body.result.structuredContent;
    },
    close: async () => {
      await previewRegistry.closeAll();
      await mcpHandler.close();
      mcpHttpServer.closeAllConnections();
      await new Promise<void>((resolve) =>
        mcpHttpServer.close(() => resolve())
      );
    },
  };
}
