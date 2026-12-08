// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createWfpExperienceBrokerFromEnv } from './wfp-broker-from-env';
import { createWfpOwnerLifecycleIntegration } from './wfp-owner-lifecycle-hooks';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const SAAS_ZONE_ID = '33333333333333333333333333333333';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const BUILD_STALE_ID = '44444444-4444-4444-8444-444444444444';
const JOB_STALE_ID = '66666666-6666-4666-8666-666666666666';
const BUILD_WINNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const JOB_WINNER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('createWfpOwnerLifecycleIntegration cross-instance promotion fencing', () => {
  it('fences an in-flight stale promotion via distributed R2 lease + post-upload head check when a newer build becomes head mid-upload', async () => {
    const manifestStale = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    manifestStale.routes = [{ path: '/', view: 'home' }];
    const releaseStale = await compileExperienceWorkerRelease({
      manifest: manifestStale,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const manifestWinner = createOrbitExperienceManifest(
      `${createOrbitInitialAppSource()}\n// winner-v2\n`
    );
    manifestWinner.routes = [{ path: '/', view: 'home' }];
    const releaseWinner = await compileExperienceWorkerRelease({
      manifest: manifestWinner,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const workerArtifacts = createWorkerReleaseArtifacts();
    workerArtifacts.retain({
      merchantId: MERCHANT_ID,
      buildId: BUILD_STALE_ID,
      buildDigest: releaseStale.buildDigest,
      sourceDigest: releaseStale.sourceDigest,
      release: releaseStale,
    });
    workerArtifacts.retain({
      merchantId: MERCHANT_ID,
      buildId: BUILD_WINNER_ID,
      buildDigest: releaseWinner.buildDigest,
      sourceDigest: releaseWinner.sourceDigest,
      release: releaseWinner,
    });

    const r2Store = new Map<string, Uint8Array>();
    const r2Etags = new Map<string, string>();
    let r2EtagSeq = 1;
    const sharedStorage = {
      putR2Object: async (k: string, b: Uint8Array) => {
        r2Store.set(k, b);
        r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
      },
      putR2ObjectIfMatch: async (
        k: string,
        b: Uint8Array,
        _ct: string,
        expectedEtag: string | null
      ) => {
        const cur = r2Store.has(k) ? (r2Etags.get(k) ?? '"etag-seed"') : null;
        if (expectedEtag === null ? cur !== null : cur !== expectedEtag) {
          return false;
        }
        r2Store.set(k, b);
        r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
        return true;
      },
      getR2Object: async (k: string) => {
        const b = r2Store.get(k) ?? null;
        if (b !== null && !r2Etags.has(k)) {
          r2Etags.set(k, `"etag-${r2EtagSeq++}"`);
        }
        return b;
      },
      getR2ObjectEtag: (k: string) =>
        r2Store.has(k) ? (r2Etags.get(k) ?? null) : null,
      deleteR2Object: async (k: string) => {
        r2Store.delete(k);
        r2Etags.delete(k);
      },
    };

    const builds = new Map([
      [
        BUILD_STALE_ID,
        {
          id: BUILD_STALE_ID,
          job_id: JOB_STALE_ID,
          build_digest: releaseStale.buildDigest,
        },
      ],
      [
        BUILD_WINNER_ID,
        {
          id: BUILD_WINNER_ID,
          job_id: JOB_WINNER_ID,
          build_digest: releaseWinner.buildDigest,
        },
      ],
    ]);
    const jobs = new Map([
      [
        JOB_STALE_ID,
        { id: JOB_STALE_ID, source_digest: releaseStale.sourceDigest },
      ],
      [
        JOB_WINNER_ID,
        { id: JOB_WINNER_ID, source_digest: releaseWinner.sourceDigest },
      ],
    ]);

    let currentPublishedBuildId = BUILD_STALE_ID;
    let edgeEnabled = false;
    const successAuditDigests: string[] = [];
    const zoneRoutes: Array<{ id: string; pattern: string; script: string }> =
      [];

    const makeQuery = (resolveRow: (eqId?: string) => unknown) => {
      let lastEqId: string | undefined;
      const q = {
        select: () => q,
        eq: (col: string, val: string) => {
          if (col === 'id') lastEqId = val;
          return q;
        },
        in: async () => ({ data: [], error: null }),
        contains: () => ({ limit: async () => ({ data: [], error: null }) }),
        maybeSingle: async () => ({ data: resolveRow(lastEqId), error: null }),
      };
      return q;
    };

    const rlsClient = {
      auth: {
        getUser: async () => ({
          data: { user: { id: ACTOR_ID } },
          error: null,
        }),
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'resolve_storefront_edge_routing') {
          return {
            data: [
              {
                custom_domain: 'shop.orbit.example',
                active_domains: ['shop.orbit.example'],
                edge_enabled: edgeEnabled,
                edge_switched_at: null,
              },
            ],
            error: null,
          };
        }
        if (fn === 'set_storefront_edge_serving_state') {
          edgeEnabled = args.p_edge_enabled === true;
          return { data: null, error: null };
        }
        if (fn === 'record_storefront_worker_audit_log') {
          if (args.p_status === 'success') {
            const ch = (args.p_changes ?? {}) as { buildDigest?: string };
            if (ch.buildDigest) successAuditDigests.push(ch.buildDigest);
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        if (table === 'merchants') {
          return makeQuery(() => ({
            id: MERCHANT_ID,
            slug: 'orbit-gadgets',
            user_id: ACTOR_ID,
            is_published: true,
            custom_storefront_edge_enabled: edgeEnabled,
          }));
        }
        if (table === 'experience_builds') {
          return makeQuery((id) => (id ? (builds.get(id) ?? null) : null));
        }
        if (table === 'experience_jobs') {
          return makeQuery((id) => (id ? (jobs.get(id) ?? null) : null));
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
    } as unknown as SupabaseClient;

    let notifyStaleUploadStarted!: () => void;
    const staleUploadStarted = new Promise<void>((resolve) => {
      notifyStaleUploadStarted = resolve;
    });
    let releaseStaleUpload!: () => void;
    const staleUploadGate = new Promise<void>((resolve) => {
      releaseStaleUpload = resolve;
    });
    const deletedStaleScripts: string[] = [];

    const makeFetch = (gateOnPut: boolean): typeof fetch =>
      (async (url, init) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        if (u.includes('/workers/dispatch/namespaces/')) {
          if (gateOnPut && method === 'PUT') {
            notifyStaleUploadStarted();
            await staleUploadGate;
          }
          if (method === 'DELETE') {
            deletedStaleScripts.push(u.split('/').pop() ?? '');
          }
          return Response.json({ success: true, result: {} });
        }
        if (u.includes(`/zones/${SAAS_ZONE_ID}/workers/routes`)) {
          if (method === 'GET') {
            return Response.json({ success: true, result: zoneRoutes });
          }
          if (method === 'POST') {
            const body = JSON.parse(String(init?.body ?? '{}')) as {
              pattern: string;
              script: string;
            };
            const created = { id: `rt-${zoneRoutes.length + 1}`, ...body };
            zoneRoutes.push(created);
            return Response.json({ success: true, result: created });
          }
        }
        return Response.json({ success: true, result: {} });
      }) as typeof fetch;

    const sharedEnv = {
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
      CLOUDFLARE_SAAS_ZONE_ID: SAAS_ZONE_ID,
      CLOUDFLARE_SAAS_ROUTE_TOKEN: 'saas-route-token',
      CF_WFP_PREVIEW_TOKEN: 'preview-token',
      CF_WFP_PROD_TOKEN: 'prod-token',
      WFP_BROKER_AUDIT_TOKEN: 'b'.repeat(32),
    };

    const instanceStale = createWfpOwnerLifecycleIntegration({
      broker: createWfpExperienceBrokerFromEnv({
        env: sharedEnv,
        storage: sharedStorage,
        fetchImpl: makeFetch(true),
      }),
      workerArtifacts,
      baseCreatePreviewLaunch: async () => ({}),
      getR2Object: sharedStorage.getR2Object,
    });
    const instanceWinner = createWfpOwnerLifecycleIntegration({
      broker: createWfpExperienceBrokerFromEnv({
        env: sharedEnv,
        storage: sharedStorage,
        fetchImpl: makeFetch(false),
      }),
      workerArtifacts,
      baseCreatePreviewLaunch: async () => ({}),
      getR2Object: sharedStorage.getR2Object,
    });

    // 1. Start stale promotion while BUILD_STALE_ID is still the published head and wait until its WfP upload is in flight
    const stalePromise = instanceStale.edgeLifecycle.onConfirmedPublication?.(
      rlsClient,
      {
        merchantId: MERCHANT_ID,
        buildId: BUILD_STALE_ID,
        action: 'publish',
        status: 'live',
      },
      { status: 'live' }
    );
    await staleUploadStarted;

    // 2. Advance published head to BUILD_WINNER_ID and launch the concurrent winner instance, then unblock the stale upload
    currentPublishedBuildId = BUILD_WINNER_ID;
    const winnerPromise = instanceWinner.edgeLifecycle.onConfirmedPublication?.(
      rlsClient,
      {
        merchantId: MERCHANT_ID,
        buildId: BUILD_WINNER_ID,
        action: 'publish',
        status: 'live',
      },
      { status: 'live' }
    );
    releaseStaleUpload();

    await expect(
      Promise.all([stalePromise, winnerPromise])
    ).resolves.toBeDefined();

    const finalSlugDescriptor = JSON.parse(
      new TextDecoder().decode(r2Store.get('routing/slugs/orbit-gadgets.json'))
    ) as { buildDigest: string };
    const finalDomainDescriptor = JSON.parse(
      new TextDecoder().decode(
        r2Store.get('routing/domains/shop.orbit.example.json')
      )
    ) as { buildDigest: string };
    expect(finalSlugDescriptor.buildDigest).toBe(releaseWinner.buildDigest);
    expect(finalDomainDescriptor.buildDigest).toBe(releaseWinner.buildDigest);
    expect(successAuditDigests).toEqual([releaseWinner.buildDigest]);
    expect(deletedStaleScripts).toHaveLength(1);
    expect(edgeEnabled).toBe(true);
  });
});
