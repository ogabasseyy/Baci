// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { deployStorefrontWorkerToWfp } from './wfp-deployer';
import { executeBrokerPreviewDeploy } from './wfp-preview-deploy';
import {
  parsePreviewGrantState,
  writeMerchantPreviewGrantIndex,
} from './wfp-preview-grant-index';
import { buildVersionedPreviewHostLabel } from './wfp-routing-retirement';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const SLUG = 'orbit-gadgets';
const BASE_CREDS = {
  accountId: ACCOUNT_ID,
  previewToken: 'preview-token-123',
  prodToken: 'prod-token-456',
  brokerAuditToken: 'b'.repeat(32),
};

function makeCasStore() {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  let seq = 0;
  return {
    objects,
    putR2Object: async (key: string, bytes: Uint8Array) => {
      objects.set(key, { bytes, etag: `etag-${++seq}` });
    },
    getR2Object: async (key: string) => objects.get(key)?.bytes ?? null,
    getR2ObjectEtag: async (key: string) => objects.get(key)?.etag ?? null,
    putR2ObjectIfMatch: async (
      key: string,
      bytes: Uint8Array,
      _ct: string,
      expectedEtag: string | null
    ) => {
      const cur = objects.get(key) ?? null;
      if (expectedEtag === null ? cur !== null : cur?.etag !== expectedEtag)
        return false;
      objects.set(key, { bytes, etag: `etag-${++seq}` });
      return true;
    },
    deleteR2Object: async (key: string) => {
      objects.delete(key);
    },
  };
}

function makeFakeSupabase(options?: { failAuditInserts?: boolean }) {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: ACTOR_ID } }, error: null }),
    },
    rpc: async (fn: string) => {
      if (fn === 'resolve_storefront_edge_routing') {
        const row = {
          merchant_id: MERCHANT_ID,
          merchant_slug: SLUG,
          is_published: true,
          custom_storefront_edge_enabled: false,
          custom_storefront_edge_switched_at: null,
          primary_domain: null,
          active_domains: [],
        };
        return { data: [row], error: null };
      }
      if (fn === 'get_preview_storefront_catalog')
        return { data: { catalogGeneration: 1, items: [] }, error: null };
      if (fn === 'record_storefront_worker_audit_log')
        return options?.failAuditInserts
          ? { data: null, error: { message: 'audit down' } }
          : { data: null, error: null };
      return { data: null, error: null };
    },
    from: (table: string) => {
      if (table === 'merchants') {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: {
              id: MERCHANT_ID,
              slug: SLUG,
              user_id: ACTOR_ID,
              is_published: true,
              custom_storefront_edge_enabled: false,
            },
            error: null,
          }),
        };
        return q;
      }
      if (table === 'audit_logs') {
        const tbl = {
          select: () => tbl,
          eq: () => tbl,
          contains: () => ({ limit: async () => ({ data: [], error: null }) }),
        };
        return tbl;
      }
      return {};
    },
  } as never as SupabaseClient;
}

describe('wfp-preview-deploy lease, corrupt-grant fail-closed, rollback CAS, and ambiguous upload reconciliation', () => {
  it('fails closed with WFP_PREVIEW_GRANT_CORRUPT instead of truncating active preview grants on malformed JSON', async () => {
    const store = makeCasStore();
    const enc = new TextEncoder();
    await store.putR2Object(
      `routing/previews/merchants/${MERCHANT_ID}.json`,
      enc.encode('{truncated-json')
    );

    expect(() => parsePreviewGrantState(enc.encode('{truncated-json'))).toThrow(
      'WFP_PREVIEW_GRANT_CORRUPT'
    );

    await expect(
      writeMerchantPreviewGrantIndex({
        merchantId: MERCHANT_ID,
        merchantSlug: SLUG,
        buildDigest: 'a'.repeat(64),
        getR2Object: store.getR2Object,
        getR2ObjectEtag: store.getR2ObjectEtag,
        putR2ObjectIfMatch: store.putR2ObjectIfMatch,
      })
    ).rejects.toThrow('WFP_PREVIEW_GRANT_CORRUPT');
  });

  it('acquires distributed merchant R2 lease during preview deploy, preserves concurrently re-added evicted digests, and blocks script DELETE when host rollback CAS fails', async () => {
    const store = makeCasStore();
    const enc = new TextEncoder();
    const release = await compileExperienceWorkerRelease({
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      mode: 'full-code',
      hostOrigin: `https://${SLUG}.mybaci.store`,
    });
    const baseInput = {
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      release,
    };

    // Seed an expired digest that would be evicted on grant write, then simulate re-addition before deletion check
    const evictedDigest = 'f'.repeat(64);
    const evictedLabel = buildVersionedPreviewHostLabel(SLUG, evictedDigest);
    await store.putR2Object(
      `routing/previews/hosts/${evictedLabel}.json`,
      enc.encode(JSON.stringify({ buildDigest: evictedDigest }))
    );
    await store.putR2Object(
      `previews/releases/${MERCHANT_ID}/${evictedDigest}/catalog.json`,
      enc.encode('{"products":[]}')
    );
    await writeMerchantPreviewGrantIndex({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      buildDigest: evictedDigest,
      previewExpiresAt: '2020-01-01T00:00:00.000Z',
      nowMs: Date.parse('2019-12-31T00:00:00.000Z'),
      getR2Object: store.getR2Object,
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
    });

    let sawLeaseDuringDeploy = false;
    let readdedOnce = false;
    const promoted = await executeBrokerPreviewDeploy(
      {
        ...BASE_CREDS,
        fetchImpl: (async () => {
          sawLeaseDuringDeploy = store.objects.has(
            `locks/merchants/${MERCHANT_ID}.json`
          );
          return Response.json({ success: true, result: {} });
        }) as typeof fetch,
        ...store,
        putR2ObjectIfMatch: async (key, bytes, ct, expectedEtag) => {
          const ok = await store.putR2ObjectIfMatch(
            key,
            bytes,
            ct,
            expectedEtag
          );
          // Immediately after grant write evicts `evictedDigest`, simulate re-addition into the grant index before deletion runs
          if (
            ok &&
            !readdedOnce &&
            key === `routing/previews/merchants/${MERCHANT_ID}.json`
          ) {
            readdedOnce = true;
            await writeMerchantPreviewGrantIndex({
              merchantId: MERCHANT_ID,
              merchantSlug: SLUG,
              buildDigest: evictedDigest,
              previewExpiresAt: '2099-01-01T00:00:00.000Z',
              getR2Object: store.getR2Object,
              getR2ObjectEtag: store.getR2ObjectEtag,
              putR2ObjectIfMatch: store.putR2ObjectIfMatch,
            });
          }
          return ok;
        },
      },
      'baci-preview.com',
      { ...baseInput, supabase: makeFakeSupabase() }
    );
    expect(sawLeaseDuringDeploy).toBe(true);
    expect(promoted.buildDigest).toBe(release.buildDigest);
    // Re-added digest's host descriptor and catalog were NOT deleted
    expect(
      store.objects.has(`routing/previews/hosts/${evictedLabel}.json`)
    ).toBe(true);
    expect(
      store.objects.has(
        `previews/releases/${MERCHANT_ID}/${evictedDigest}/catalog.json`
      )
    ).toBe(true);

    // When audit fails AND a concurrent writer changed the preview host ETag before rollback putIfMatch, script DELETE is blocked and janitor marker is written
    const rollbackStore = makeCasStore();
    const methodsSeen: string[] = [];
    let mutatedHostBeforeRollback = false;
    await expect(
      executeBrokerPreviewDeploy(
        {
          ...BASE_CREDS,
          fetchImpl: (async (_url, init) => {
            methodsSeen.push(init?.method ?? 'GET');
            return Response.json({ success: true, result: {} });
          }) as typeof fetch,
          ...rollbackStore,
          putR2ObjectIfMatch: async (key, bytes, ct, expectedEtag) => {
            if (
              key.startsWith('routing/previews/hosts/') &&
              expectedEtag !== null &&
              !mutatedHostBeforeRollback
            ) {
              mutatedHostBeforeRollback = true;
              await rollbackStore.putR2Object(
                key,
                enc.encode('{"concurrentWriter":true}')
              );
            }
            return rollbackStore.putR2ObjectIfMatch(
              key,
              bytes,
              ct,
              expectedEtag
            );
          },
        },
        'baci-preview.com',
        {
          ...baseInput,
          supabase: makeFakeSupabase({ failAuditInserts: true }),
        }
      )
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');

    expect(methodsSeen).toEqual(['PUT']);
    expect(
      Array.from(rollbackStore.objects.keys()).some((k) =>
        k.startsWith('reconciliation/unactivated/baci-storefront-preview/')
      )
    ).toBe(true);
    // Ambiguous WfP upload HTTP 504 reconciles unactivated script
    const ambigMethods: string[] = [];
    await expect(
      deployStorefrontWorkerToWfp({
        ...BASE_CREDS,
        ...baseInput,
        environment: 'preview',
        supabase: makeFakeSupabase(),
        canDeleteUploadedScriptOnRollback: () => true,
        fetchImpl: (async (_url, init) => {
          const method = init?.method ?? 'GET';
          ambigMethods.push(method);
          if (method === 'PUT') {
            return new Response('gateway timeout', { status: 504 });
          }
          return new Response(null, { status: 200 });
        }) as typeof fetch,
        uploadReleaseAsset: rollbackStore.putR2Object,
      })
    ).rejects.toThrow('WFP_UPLOAD_FAILED_504');
    expect(ambigMethods).toEqual(['PUT', 'DELETE']);
  });
});
