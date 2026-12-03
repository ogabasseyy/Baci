import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { BUILDER_METADATA_URL } from '@/lib/builder-connector/resource';
import { createBuilderBackendClient } from '../../builder-mcp-server/backend-client';
import { createBuilderMcpHttpHandler } from '../../builder-mcp-server/http';
import type { BuilderIdentity } from '../../src/lib/builder-connector/types';
import { requireExperienceOwner } from '../../src/lib/experience/authorization';
import { runExperienceBuild } from '../../src/lib/experience/local-build-supervisor';
import { createExperienceToolDispatcher } from '../../src/lib/experience/tool-dispatcher';
import { createExperienceGateway } from '../../src/lib/experience/tool-gateway';
import { createWorkerPreviewSessionRegistry } from '../../src/lib/experience/worker-preview-launch';
import { createWorkerReleaseArtifacts } from '../../src/lib/experience/worker-release-artifacts';
import { createTransientOutputStore } from '../../tools/experience-runner/transient-output-store';
import { createCommerceEngineFixture } from '../experience-commerce/cart-engine-fixture';
import { startCommerceDataApi } from '../experience-commerce/data-api';
import {
  applyMilestone1DatabaseSchemaAndSeed,
  MERCHANT_B_ID,
  VARIANT_OBSIDIAN_ID,
  VARIANT_SILVER_ID,
} from './milestone1-db-schema.test-support';
import { hash } from './sql.test-support';
import { runVerifierTransaction } from './verifier-transaction';

export { SECRET_COST_PRICE } from './milestone1-db-schema.test-support';

export async function startMilestone1DatabaseCluster() {
  const f = await createCommerceEngineFixture();
  let api: Awaited<ReturnType<typeof startCommerceDataApi>> | undefined;
  let mcpClose: (() => Promise<void>) | undefined;
  let pooled: { release: () => void } | undefined;
  try {
    const connected = await f.pool.connect();
    pooled = connected;
    const seeded = await applyMilestone1DatabaseSchemaAndSeed(f);
    api = await startCommerceDataApi(f);
    const anonClient = createClient(api.url, api.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const userClientFor = (actor: string, session: string): SupabaseClient => {
      const jwt = api?.ownerToken(actor, session) ?? '';
      return createClient(api?.url ?? '', api?.anonKey ?? '', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          headers: { Authorization: `Bearer ${jwt}` },
          fetch: (input, init) =>
            new URL(String(input)).pathname === '/auth/v1/user'
              ? Promise.resolve(
                  Response.json({
                    id: actor,
                    aud: 'authenticated',
                    role: 'authenticated',
                    email: 'owner@orbit.test',
                    created_at: new Date().toISOString(),
                  })
                )
              : fetch(input, init),
        },
      });
    };

    const clientA = userClientFor(seeded.owner, seeded.session);
    const clientB = userClientFor(seeded.actorB, seeded.sessionB);
    const workerArtifacts = createWorkerReleaseArtifacts();
    const previewRegistry = createWorkerPreviewSessionRegistry({
      workerArtifacts,
      anonClient,
    });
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
      [
        'oauth.merchant.a',
        mkId(seeded.owner, seeded.connectionA, seeded.merchant),
      ],
      [
        'oauth.merchant.b',
        mkId(seeded.actorB, seeded.connectionB, MERCHANT_B_ID),
      ],
    ]);
    const buildKey = randomBytes(32);
    const transient = createTransientOutputStore();
    const mkVariant = (id: string, label: string, price: number) => ({
      id,
      label,
      price,
      available: true,
    });
    const dispatcher = createExperienceToolDispatcher({
      rendering: 'prerender-private',
      resolveUserClient: async (id) =>
        id.actorUserId === seeded.owner ? clientA : clientB,
      finalizeBuild: async (ctx, input) => {
        const r = await runExperienceBuild(ctx, input, {
          key: buildKey,
          toolchainDigest: hash('milestone1-worker-v1'),
          hostOrigin: 'http://127.0.0.1:4100',
          transient,
          workerCompiler: {
            merchantSlug: 'orbit-gadgets',
            mode: 'full-code',
            hostOrigin: 'https://orbit-gadgets.mybaci.store',
            artifacts: workerArtifacts,
          },
          bootstrap: async () => ({
            catalog: {
              revision: '1:1',
              products: [
                {
                  id: seeded.productId,
                  slug: 'orbit-pro-x',
                  name: 'Orbit Pro X',
                  price: 850000,
                  currency: 'NGN',
                  image: null,
                  variants: [
                    mkVariant(VARIANT_SILVER_ID, '128GB Silver', 850000),
                    mkVariant(VARIANT_OBSIDIAN_ID, '256GB Obsidian', 920000),
                  ],
                },
              ],
            },
            currency: 'NGN',
            capabilities: [
              'catalog.read',
              'cart.read-public',
              'cart.mutate',
              'checkout.prepare',
              'checkout.open',
              'navigation',
            ],
            route: {
              epoch: 1,
              routeId: 'home',
              canonicalPath: '/',
              params: {},
              publicDataRevision: '1:1',
            },
          }),
          recordVerifiedEvidence: (ev) =>
            runVerifierTransaction(connected, async () => {
              await connected.query(
                'INSERT INTO experience_evidence(merchant_id,job_id,attempt_nonce,build_digest,receipt_digest,host_origin,worker_build_digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
                [
                  ev.merchantId,
                  ev.jobId,
                  ev.attemptNonce,
                  ev.buildDigest,
                  ev.receiptDigest,
                  ev.hostOrigin,
                  ev.workerBuildDigest ?? null,
                ]
              );
            }),
        });
        return { buildId: r.buildId, buildDigest: r.buildDigest };
      },
      preview: async (ctx, input) => {
        const owner = await requireExperienceOwner(ctx);
        const b = await owner.supabase
          .from('experience_builds')
          .select('build_digest,job_id')
          .eq('merchant_id', owner.merchantId)
          .eq('id', input.buildId)
          .maybeSingle();
        if (b.error || !b.data) throw new Error('NOT_FOUND');
        const j = await owner.supabase
          .from('experience_jobs')
          .select('source_digest')
          .eq('merchant_id', owner.merchantId)
          .eq('id', b.data.job_id)
          .maybeSingle();
        if (j.error || !j.data) throw new Error('NOT_FOUND');
        const session = await previewRegistry.issueSession({
          merchantId: owner.merchantId,
          merchantSlug: 'orbit-gadgets',
          ownerUserId: owner.actorUserId,
          buildId: input.buildId,
          buildDigest: b.data.build_digest as string,
          sourceDigest: j.data.source_digest as string,
        });
        return {
          evidenceId: randomUUID(),
          buildId: input.buildId,
          buildDigest: b.data.build_digest as string,
          previewUrl: `https://orbit-gadgets.mybaci.store/?preview_token=${session.previewToken}`,
        };
      },
    });

    const gateway = createExperienceGateway({
      metadataUrl: BUILDER_METADATA_URL,
      authenticate: (req) => {
        const found = identities.get(
          req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
        );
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
          const u = new URL(String(url));
          return gateway(
            new Request(u.href, init),
            u.pathname.split('/').at(-1) ?? ''
          );
        },
      }),
    });
    const srv = createServer((req, res) => void mcpHandler.handle(req, res));
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('No MCP port');
    const mcpEndpoint = `http://127.0.0.1:${addr.port}/builder/mcp`;
    mcpClose = async () => {
      await mcpHandler.close();
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    };
    return {
      actorA: seeded.owner,
      actorB: seeded.actorB,
      anonClient,
      api,
      clientA,
      clientB,
      f,
      mcpEndpoint,
      merchantA: seeded.merchant,
      previewRegistry,
      productId: seeded.productId,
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
        return (
          (await res.json()) as {
            result: { structuredContent: Record<string, unknown> };
          }
        ).result.structuredContent;
      },
      close: async () => {
        await previewRegistry.closeAll();
        await mcpClose?.();
        pooled?.release();
        await api?.close();
        await f.close();
      },
    };
  } catch (error) {
    await mcpClose?.();
    pooled?.release();
    await api?.close();
    await f.close();
    throw error;
  }
}
