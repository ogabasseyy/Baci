// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./approval-service', () => ({
  loadDraftApproval: vi.fn(),
  confirmDraftApply: vi.fn(async () => ({ version: 1 })),
}));
vi.mock('./publication-service', () => ({
  loadLifecycleApproval: vi.fn(),
  confirmExperiencePublication: vi.fn(),
}));
vi.mock('./mode-exit-service', () => ({
  confirmExperienceModeExit: vi.fn(async () => ({ status: 'legacy' })),
}));

import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createOwnerLifecycleRuntime } from './owner-lifecycle-runtime';
import {
  confirmExperiencePublication,
  loadLifecycleApproval,
} from './publication-service';
import { createWfpExperienceBrokerFromEnv } from './wfp-broker-from-env';
import { createWfpOwnerLifecycleIntegration } from './wfp-owner-lifecycle-hooks';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const SAAS_ZONE_ID = '33333333333333333333333333333333';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const BUILD_ID = '44444444-4444-4444-8444-444444444444';
const APPROVAL_ID = '55555555-5555-4555-8555-555555555555';

describe('createWfpOwnerLifecycleIntegration + createOwnerLifecycleRuntime', () => {
  it('wires preview launch, confirmed publish/rollback promotion (with SaaS custom-domain route attach), and mode-exit unpublish under normal RLS', async () => {
    const manifest = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    manifest.routes = [{ path: '/', view: 'home' }];
    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const workerArtifacts = createWorkerReleaseArtifacts();
    workerArtifacts.retain({
      merchantId: MERCHANT_ID,
      buildId: BUILD_ID,
      buildDigest: release.buildDigest,
      sourceDigest: release.sourceDigest,
      release,
    });

    const r2Store = new Map<string, Uint8Array>();
    const zoneRoutes: Array<{ id: string; pattern: string; script: string }> =
      [];
    const auditActions: string[] = [];
    const buildRowsById = new Map<
      string,
      { id: string; job_id: string; build_digest: string }
    >([
      [
        BUILD_ID,
        {
          id: BUILD_ID,
          job_id: '66666666-6666-4666-8666-666666666666',
          build_digest: release.buildDigest,
        },
      ],
    ]);
    const jobRowsById = new Map<string, { id: string; source_digest: string }>([
      [
        '66666666-6666-4666-8666-666666666666',
        {
          id: '66666666-6666-4666-8666-666666666666',
          source_digest: release.sourceDigest,
        },
      ],
    ]);
    const edgeStateFlags: boolean[] = [];
    let currentPublishedBuildId = BUILD_ID;

    const r2Etags = new Map<string, string>();
    let r2EtagSeq = 1;
    const makeCasStorage = (store: Map<string, Uint8Array>) => ({
      putR2Object: async (k: string, b: Uint8Array) => {
        store.set(k, b);
        r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
      },
      putR2ObjectIfMatch: async (
        k: string,
        b: Uint8Array,
        _ct: string,
        expectedEtag: string | null
      ) => {
        const cur = store.has(k) ? (r2Etags.get(k) ?? '"etag-seed"') : null;
        if (expectedEtag === null ? cur !== null : cur !== expectedEtag) {
          return false;
        }
        store.set(k, b);
        r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
        return true;
      },
      getR2Object: async (k: string) => {
        const b = store.get(k) ?? null;
        if (b !== null && !r2Etags.has(k)) {
          r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
        }
        return b;
      },
      getR2ObjectEtag: (k: string) =>
        store.has(k) ? (r2Etags.get(k) ?? null) : null,
      deleteR2Object: async (k: string) => {
        store.delete(k);
        r2Etags.delete(k);
      },
    });

    const broker = createWfpExperienceBrokerFromEnv({
      env: {
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        CLOUDFLARE_SAAS_ZONE_ID: SAAS_ZONE_ID,
        CLOUDFLARE_SAAS_ROUTE_TOKEN: 'saas-route-token',
        CF_WFP_PREVIEW_TOKEN: 'preview-token',
        CF_WFP_PROD_TOKEN: 'prod-token',
        WFP_BROKER_AUDIT_TOKEN: 'b'.repeat(32),
      },
      storage: makeCasStorage(r2Store),
      fetchImpl: (async (url, init) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        if (u.includes(`/zones/${SAAS_ZONE_ID}/workers/routes`)) {
          if (method === 'GET') {
            return Response.json({ success: true, result: zoneRoutes });
          }
          if (method === 'POST') {
            const body = JSON.parse(String(init?.body ?? '{}')) as {
              pattern: string;
              script: string;
            };
            const created = { id: 'rt-1', ...body };
            zoneRoutes.push(created);
            return Response.json({ success: true, result: created });
          }
          if (method === 'DELETE') {
            zoneRoutes.length = 0;
            return Response.json({ success: true, result: { id: 'rt-1' } });
          }
        }
        return Response.json({ success: true, result: {} });
      }) as typeof fetch,
    });

    const rlsClient = {
      auth: {
        getUser: async () => ({
          data: { user: { id: ACTOR_ID } },
          error: null,
        }),
      },
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'set_storefront_edge_serving_state') {
          edgeStateFlags.push(Boolean(args?.p_edge_enabled));
          return { data: null, error: null };
        }
        if (fn === 'record_storefront_worker_audit_log') {
          auditActions.push(String(args?.p_action ?? ''));
          return { data: null, error: null };
        }
        return {
          data: [
            {
              custom_domain: 'shop.orbit.example',
              active_domains: ['shop.orbit.example'],
              edge_enabled: true,
              edge_switched_at: '2026-12-08T00:00:00Z',
            },
          ],
          error: null,
        };
      },
      from: (table: string) => {
        const makeQuery = (
          resolveData: (filters: Map<string, unknown>) => unknown
        ) => {
          const filters = new Map<string, unknown>();
          const q = {
            select: () => q,
            eq: (col: string, val: unknown) => {
              filters.set(col, val);
              return q;
            },
            order: () => q,
            range: async () => ({ data: [], error: null }),
            in: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({
              data: resolveData(filters),
              error: null,
            }),
          };
          return q;
        };
        if (table === 'merchants') {
          return makeQuery(() => ({
            id: MERCHANT_ID,
            slug: 'orbit-gadgets',
            user_id: ACTOR_ID,
          }));
        }
        if (table === 'experience_builds') {
          return makeQuery(
            (f) => buildRowsById.get(String(f.get('id') ?? '')) ?? null
          );
        }
        if (table === 'experience_jobs') {
          return makeQuery(
            (f) => jobRowsById.get(String(f.get('id') ?? '')) ?? null
          );
        }
        if (table === 'experience_published_heads') {
          return makeQuery(() => ({
            merchant_id: MERCHANT_ID,
            build_id: currentPublishedBuildId,
            publication_revision: 1,
          }));
        }
        return makeQuery(() => null);
      },
    } as never as SupabaseClient;

    const integration = createWfpOwnerLifecycleIntegration({
      broker,
      workerArtifacts,
      baseCreatePreviewLaunch: async () => ({ bindingId: 'bind-1' }),
    });
    const runtime = createOwnerLifecycleRuntime(
      integration.createPreviewLaunch,
      {
        attest: vi.fn(async () => {}),
        verifyCommitted: vi.fn(async () => {}),
      },
      integration.edgeLifecycle
    );

    // 1. Concurrent preview launches for the same merchant serialize grant updates so neither buildDigest is lost
    const manifestB = createOrbitExperienceManifest(
      `${createOrbitInitialAppSource()}\n// preview-variant-b`
    );
    manifestB.routes = [{ path: '/', view: 'home' }];
    const releaseB = await compileExperienceWorkerRelease({
      manifest: manifestB,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const buildIdB = '88888888-8888-4888-8888-888888888888';
    const jobIdB = '99999999-9999-4999-8999-999999999999';
    buildRowsById.set(buildIdB, {
      id: buildIdB,
      job_id: jobIdB,
      build_digest: releaseB.buildDigest,
    });
    jobRowsById.set(jobIdB, {
      id: jobIdB,
      source_digest: releaseB.sourceDigest,
    });
    workerArtifacts.retain({
      merchantId: MERCHANT_ID,
      buildId: buildIdB,
      buildDigest: releaseB.buildDigest,
      sourceDigest: releaseB.sourceDigest,
      release: releaseB,
    });
    const [previewLaunch, previewLaunchB] = (await Promise.all([
      runtime.createPreviewLaunch(
        { supabase: rlsClient, merchantId: MERCHANT_ID },
        { buildId: BUILD_ID }
      ),
      runtime.createPreviewLaunch(
        { supabase: rlsClient, merchantId: MERCHANT_ID },
        { buildId: buildIdB }
      ),
    ])) as [
      { bindingId: string; wfpPreviewOrigin: string },
      { bindingId: string; wfpPreviewOrigin: string },
    ];
    expect(previewLaunch.bindingId).toBe('bind-1');
    expect(previewLaunch.wfpPreviewOrigin).toContain('.baci-preview.com');
    expect(previewLaunchB.wfpPreviewOrigin).toContain('.baci-preview.com');
    const grantIndex = JSON.parse(
      new TextDecoder().decode(
        r2Store.get(
          `routing/previews/merchants/${MERCHANT_ID.toLowerCase()}.json`
        )
      )
    ) as { activeDigests: string[] };
    expect(grantIndex.activeDigests).toEqual(
      expect.arrayContaining([
        release.buildDigest.toLowerCase(),
        releaseB.buildDigest.toLowerCase(),
      ])
    );

    // 2. Confirmed publication promotes Worker, writes R2 descriptors, enables edge state, and attaches SaaS custom-domain route
    vi.mocked(loadLifecycleApproval)
      .mockResolvedValueOnce({
        merchantId: MERCHANT_ID,
        buildId: BUILD_ID,
        action: 'publish',
        status: 'confirmation-required',
      })
      .mockResolvedValueOnce({ status: 'live' });
    vi.mocked(confirmExperiencePublication).mockResolvedValueOnce({
      status: 'verifying',
      receiptId: APPROVAL_ID,
    });
    await expect(
      runtime.approval?.confirmPublication?.(rlsClient, APPROVAL_ID)
    ).resolves.toEqual({ status: 'live' });
    expect(r2Store.has('routing/slugs/orbit-gadgets.json')).toBe(true);
    expect(r2Store.has('routing/domains/shop.orbit.example.json')).toBe(true);
    expect(zoneRoutes).toEqual([
      {
        id: 'rt-1',
        pattern: 'shop.orbit.example/*',
        script: 'baci-storefront-dispatch',
      },
    ]);

    // 3. Stale superseded confirmation (build_id no longer matches experience_published_heads) skips edge overwrite
    currentPublishedBuildId = '77777777-7777-4777-8777-777777777777';
    vi.mocked(loadLifecycleApproval)
      .mockResolvedValueOnce({
        merchantId: MERCHANT_ID,
        buildId: BUILD_ID,
        action: 'publish',
        status: 'confirmation-required',
      })
      .mockResolvedValueOnce({ status: 'live' });
    vi.mocked(confirmExperiencePublication).mockResolvedValueOnce({
      status: 'verifying',
      receiptId: APPROVAL_ID,
    });
    const auditsBeforeSuperseded = auditActions.length;
    await runtime.approval?.confirmPublication?.(rlsClient, APPROVAL_ID);
    expect(auditActions).toHaveLength(auditsBeforeSuperseded);

    // 4. Mode exit unpublishes R2 descriptors, detaches SaaS custom-domain route, and disables edge state
    vi.mocked(loadLifecycleApproval).mockResolvedValueOnce({
      merchantId: MERCHANT_ID,
      effect: 'unpublish',
      status: 'confirmation-required',
    });
    await expect(
      runtime.approval?.confirmModeExit?.(rlsClient, APPROVAL_ID)
    ).resolves.toEqual({ status: 'legacy' });
    expect(r2Store.has('routing/slugs/orbit-gadgets.json')).toBe(false);
    expect(zoneRoutes).toEqual([]);
    expect(edgeStateFlags).toEqual([true, false]);
    expect(auditActions).toEqual([
      'storefront_worker_preview_deploy',
      'storefront_worker_preview_deploy',
      'storefront_worker_prod_deploy',
      'storefront_worker_unpublish',
    ]);
  });
});
