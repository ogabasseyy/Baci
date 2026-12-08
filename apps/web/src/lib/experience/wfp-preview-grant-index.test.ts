// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { executeBrokerPreviewDeploy } from './wfp-preview-deploy';
import { writeMerchantPreviewGrantIndex } from './wfp-preview-grant-index';
import { reapExpiredMerchantPreviewSnapshots } from './wfp-preview-reaper';
import { buildVersionedPreviewHostLabel } from './wfp-routing-retirement';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const SLUG = 'orbit-gadgets';

function makeInMemoryCasStore() {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  let seq = 0;
  return {
    objects,
    putR2Object: async (key: string, bytes: Uint8Array) => {
      seq += 1;
      objects.set(key, { bytes, etag: `etag-${seq}` });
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
      if (expectedEtag === null) {
        if (cur !== null) return false;
      } else if (!cur || cur.etag !== expectedEtag) {
        return false;
      }
      seq += 1;
      objects.set(key, { bytes, etag: `etag-${seq}` });
      return true;
    },
    deleteR2Object: async (key: string) => {
      objects.delete(key);
    },
  };
}

describe('wfp-preview-grant-index 32-digest cap & oldest-preview retirement', () => {
  it('retires the evicted 33rd preview host descriptor and staged catalog when a merchant exceeds 32 active preview digests', async () => {
    const store = makeInMemoryCasStore();
    const enc = new TextEncoder();

    const preSeedDigests: string[] = [];
    for (let i = 1; i <= 32; i++) {
      const digest = i.toString(16).padStart(2, '0').padEnd(64, '0');
      preSeedDigests.push(digest);
      const label = buildVersionedPreviewHostLabel(SLUG, digest);
      await store.putR2Object(
        `routing/previews/hosts/${label}.json`,
        enc.encode(
          JSON.stringify({ merchantId: MERCHANT_ID, buildDigest: digest })
        )
      );
      const basePrefix = `previews/releases/${MERCHANT_ID}/${digest}`;
      await store.putR2Object(
        `${basePrefix}/shards/shard-0.json`,
        enc.encode('{"products":[{"id":"p1"}]}')
      );
      await store.putR2Object(
        `${basePrefix}/shards/shard-1.json`,
        enc.encode('{"products":[{"id":"p2"}]}')
      );
      await store.putR2Object(
        `${basePrefix}/catalog.json`,
        enc.encode('{"shardCount":2}')
      );
      const assetKeys = [
        `${basePrefix}/assets/client.111111111111.js`,
        `${basePrefix}/assets/styles.111111111111.css`,
        `${basePrefix}/assets/declared/hero-logo`,
      ];
      for (const ak of assetKeys) {
        await store.putR2Object(ak, enc.encode('asset-bytes'));
      }
      await store.putR2Object(
        `${basePrefix}/assets-manifest.json`,
        enc.encode(JSON.stringify({ assetKeys }))
      );
      await writeMerchantPreviewGrantIndex({
        merchantId: MERCHANT_ID,
        merchantSlug: SLUG,
        buildDigest: digest,
        getR2Object: store.getR2Object,
        getR2ObjectEtag: store.getR2ObjectEtag,
        putR2ObjectIfMatch: store.putR2ObjectIfMatch,
      });
    }

    const oldestDigest = preSeedDigests[0] ?? '';
    const oldestLabel = buildVersionedPreviewHostLabel(SLUG, oldestDigest);
    expect(
      store.objects.has(`routing/previews/hosts/${oldestLabel}.json`)
    ).toBe(true);
    expect(
      store.objects.has(
        `previews/releases/${MERCHANT_ID}/${oldestDigest}/catalog.json`
      )
    ).toBe(true);

    const release33 = await compileExperienceWorkerRelease({
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      mode: 'full-code',
      hostOrigin: `https://${SLUG}.mybaci.store`,
    });
    const fakeSupabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: ACTOR_ID } },
          error: null,
        }),
      },
      rpc: async (fn: string) => {
        if (fn === 'resolve_storefront_edge_routing') {
          return {
            data: [
              {
                merchant_id: MERCHANT_ID,
                merchant_slug: SLUG,
                is_published: true,
                custom_storefront_edge_enabled: false,
                custom_storefront_edge_switched_at: null,
                primary_domain: null,
                active_domains: [],
              },
            ],
            error: null,
          };
        }
        if (fn === 'get_preview_storefront_catalog') {
          return {
            data: { catalogGeneration: 1, items: [] },
            error: null,
          };
        }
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
            contains: () => ({
              limit: async () => ({ data: [], error: null }),
            }),
          };
          return tbl;
        }
        return {};
      },
    } as never as SupabaseClient;

    const promoted33 = await executeBrokerPreviewDeploy(
      {
        accountId: ACCOUNT_ID,
        previewToken: 'preview-token-123',
        prodToken: 'prod-token-456',
        brokerAuditToken: 'b'.repeat(32),
        fetchImpl: (async () =>
          Response.json({ success: true, result: {} })) as typeof fetch,
        ...store,
      },
      'baci-preview.com',
      {
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: SLUG,
        release: release33,
        supabase: fakeSupabase,
      }
    );

    expect(promoted33.buildDigest).toBe(release33.buildDigest);
    const oldestBase = `previews/releases/${MERCHANT_ID}/${oldestDigest}`;
    for (const retiredKey of [
      `routing/previews/hosts/${oldestLabel}.json`,
      `${oldestBase}/shards/shard-0.json`,
      `${oldestBase}/shards/shard-1.json`,
      `${oldestBase}/catalog.json`,
      `${oldestBase}/assets/client.111111111111.js`,
      `${oldestBase}/assets/styles.111111111111.css`,
      `${oldestBase}/assets/declared/hero-logo`,
      `${oldestBase}/assets-manifest.json`,
    ]) {
      expect(store.objects.has(retiredKey)).toBe(false);
    }
    // 2nd preview and new 33rd preview remain active
    const secondDigest = preSeedDigests[1] ?? '';
    const secondLabel = buildVersionedPreviewHostLabel(SLUG, secondDigest);
    expect(
      store.objects.has(`routing/previews/hosts/${secondLabel}.json`)
    ).toBe(true);
    expect(store.objects.has(promoted33.routingKey)).toBe(true);

    // Reaps expired preview snapshots, shards, assets, host descriptor, and grant-index entry keyed off previewExpiresAt
    const expiredDigest = 'e'.repeat(64);
    const expiredLabel = buildVersionedPreviewHostLabel(SLUG, expiredDigest);
    const expiredBase = `previews/releases/${MERCHANT_ID}/${expiredDigest}`;
    await store.putR2Object(
      `routing/previews/hosts/${expiredLabel}.json`,
      enc.encode(
        JSON.stringify({
          merchantId: MERCHANT_ID,
          buildDigest: expiredDigest,
          previewExpiresAt: '2026-01-01T00:00:00.000Z',
        })
      )
    );
    await store.putR2Object(
      `${expiredBase}/catalog.json`,
      enc.encode('{"products":[]}')
    );
    await store.putR2Object(
      `${expiredBase}/assets/client.js`,
      enc.encode('console.log(1);')
    );
    await store.putR2Object(
      `${expiredBase}/assets-manifest.json`,
      enc.encode(
        JSON.stringify({ assetKeys: [`${expiredBase}/assets/client.js`] })
      )
    );
    await writeMerchantPreviewGrantIndex({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      buildDigest: expiredDigest,
      previewExpiresAt: '2026-01-01T00:00:00.000Z',
      nowMs: Date.parse('2025-12-31T12:00:00.000Z'),
      getR2Object: store.getR2Object,
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
    });

    const reaped = await reapExpiredMerchantPreviewSnapshots({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      nowMs: Date.parse('2026-01-02T00:00:00.000Z'),
      getR2Object: store.getR2Object,
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
      deleteR2Object: store.deleteR2Object,
    });
    expect(reaped.reapedDigests).toEqual([expiredDigest]);
    expect(
      store.objects.has(`routing/previews/hosts/${expiredLabel}.json`)
    ).toBe(false);
    expect(store.objects.has(`${expiredBase}/catalog.json`)).toBe(false);
    expect(store.objects.has(`${expiredBase}/assets/client.js`)).toBe(false);
    expect(store.objects.has(`${expiredBase}/assets-manifest.json`)).toBe(
      false
    );
    expect(store.objects.has(promoted33.routingKey)).toBe(true);
  });
});
