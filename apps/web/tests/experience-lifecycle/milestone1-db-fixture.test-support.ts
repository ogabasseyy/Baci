import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createBuilderBackendClient } from '../../builder-mcp-server/backend-client';
import { createBuilderMcpHttpHandler } from '../../builder-mcp-server/http';
import type { BuilderIdentity } from '../../src/lib/builder-connector/types';
import { runExperienceBuild } from '../../src/lib/experience/local-build-supervisor';
import { createExperienceToolDispatcher } from '../../src/lib/experience/tool-dispatcher';
import { createExperienceGateway } from '../../src/lib/experience/tool-gateway';
import { createWorkerReleaseArtifacts } from '../../src/lib/experience/worker-release-artifacts';
import { createTransientOutputStore } from '../../tools/experience-runner/transient-output-store';
import { createCommerceEngineFixture } from '../experience-commerce/cart-engine-fixture';
import { startCommerceDataApi } from '../experience-commerce/data-api';
import {
  applyMilestone1DatabaseSchemaAndSeed,
  MERCHANT_B_ID,
  SECRET_COST_PRICE,
  VARIANT_OBSIDIAN_ID,
  VARIANT_SILVER_ID,
} from './milestone1-db-schema.test-support';
import { hash } from './sql.test-support';
import { runVerifierTransaction } from './verifier-transaction';

export {
  MERCHANT_B_ID,
  SECRET_COST_PRICE,
  VARIANT_OBSIDIAN_ID,
  VARIANT_SILVER_ID,
};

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
          fetch: (input, init) => {
            const url = new URL(String(input));
            if (url.pathname === '/auth/v1/user') {
              return Promise.resolve(
                Response.json({
                  id: actor,
                  aud: 'authenticated',
                  role: 'authenticated',
                  email: 'owner@orbit.test',
                  created_at: new Date().toISOString(),
                })
              );
            }
            return fetch(input, init);
          },
        },
      });
    };

    const clientA = userClientFor(seeded.owner, seeded.session);
    const clientB = userClientFor(seeded.actorB, seeded.sessionB);
    const workerArtifacts = createWorkerReleaseArtifacts();
    const previewTokens = new Map<string, string>();
    const scopes = new Set([
      'storefront.read',
      'storefront.write',
      'storefront.publish',
    ] as const);
    const identities = new Map<string, BuilderIdentity>([
      [
        'oauth.merchant.a',
        {
          actorUserId: seeded.owner,
          connectionId: seeded.connectionA,
          grantVersion: 1,
          allowedMerchantIds: [seeded.merchant],
          scopes,
          allowCreateStore: false,
        },
      ],
      [
        'oauth.merchant.b',
        {
          actorUserId: seeded.actorB,
          connectionId: seeded.connectionB,
          grantVersion: 1,
          allowedMerchantIds: [MERCHANT_B_ID],
          scopes,
          allowCreateStore: false,
        },
      ],
    ]);

    const buildKey = randomBytes(32);
    const transient = createTransientOutputStore();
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
                    {
                      id: VARIANT_SILVER_ID,
                      label: '128GB Silver',
                      price: 850000,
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
                'INSERT INTO experience_evidence(merchant_id,job_id,attempt_nonce,build_digest,receipt_digest,host_origin) VALUES($1,$2,$3,$4,$5,$6)',
                [
                  ev.merchantId,
                  ev.jobId,
                  ev.attemptNonce,
                  ev.buildDigest,
                  ev.receiptDigest,
                  ev.hostOrigin,
                ]
              );
            }),
        });
        return { buildId: r.buildId, buildDigest: r.buildDigest };
      },
      preview: async (ctx, input) => {
        const b = await ctx.supabase
          .from('experience_builds')
          .select('build_digest')
          .eq('merchant_id', ctx.merchantId)
          .eq('id', input.buildId)
          .maybeSingle();
        if (b.error || !b.data) throw new Error('NOT_FOUND');
        const token = `prv_${randomUUID().replace(/-/g, '')}`;
        previewTokens.set(input.buildId, token);
        return {
          evidenceId: randomUUID(),
          buildId: input.buildId,
          buildDigest: b.data.build_digest as string,
          previewUrl: `https://orbit-gadgets.mybaci.store/?preview_token=${token}`,
        };
      },
    });

    const gateway = createExperienceGateway({
      authenticate: (req) => {
        const found = identities.get(
          req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
        );
        if (!found) return Promise.reject(new Error('UNAUTHORIZED'));
        return Promise.resolve(found);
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
      previewTokens,
      productId: seeded.productId,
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
        const body = (await res.json()) as {
          result: { structuredContent: Record<string, unknown> };
        };
        return body.result.structuredContent;
      },
      close: async () => {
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
