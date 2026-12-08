// @vitest-environment node
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import {
  buildVersionedPreviewHostLabel,
  createWfpExperienceBroker,
} from './wfp-lifecycle-broker';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';

describe('createWfpExperienceBroker', () => {
  it('promotes preview, publish, and rollback releases with scoped tokens, custom-domain rollback sync, and <=63-char DNS labels', async () => {
    const longSlug = 'a'.repeat(63);
    const boundedLabel = buildVersionedPreviewHostLabel(
      longSlug,
      'f'.repeat(64)
    );
    expect(boundedLabel.length).toBeLessThanOrEqual(63);
    expect(boundedLabel).toMatch(/--f{12}$/);

    const release = await compileExperienceWorkerRelease({
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const heroBytes = new Uint8Array([1, 2, 3]);
    const heroSha256 = createHash('sha256').update(heroBytes).digest('hex');
    const homeOnlyManifest = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    homeOnlyManifest.routes = [{ path: '/', view: 'home' }];
    const homeOnlyRelease = await compileExperienceWorkerRelease({
      manifest: homeOnlyManifest,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const heroManifest = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    heroManifest.routes = [{ path: '/', view: 'home' }];
    heroManifest.assets = [{ assetId: 'hero-banner', alt: 'Hero Banner' }];
    const heroRelease = await compileExperienceWorkerRelease({
      manifest: heroManifest,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      declaredAssetHashes: { 'hero-banner': heroSha256 },
    });

    const r2Objects = new Map<string, string>();
    const writeLog: string[] = [];
    const auditActions: string[] = [];

    const edgeStateCalls: Record<string, unknown>[] = [];
    let activeCustomDomain: string | null = 'orbit.example';
    let activeSwitchedAt: string | null = '2026-12-06T00:00:00Z';
    const mockSupabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: ACTOR_ID } },
          error: null,
        }),
      },
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'set_storefront_edge_serving_state') {
          edgeStateCalls.push(args ?? {});
          return { data: null, error: null };
        }
        if (fn === 'record_storefront_worker_audit_log') {
          expect(args?.p_changes).not.toHaveProperty('brokerToken');
          auditActions.push(String(args?.p_action ?? ''));
          return { data: null, error: null };
        }
        return {
          data: [
            {
              custom_domain: activeCustomDomain,
              edge_enabled: true,
              edge_switched_at: activeSwitchedAt,
            },
          ],
          error: null,
        };
      },
      from: (table: string) => {
        if (table === 'merchants') {
          const q = {
            select: () => q,
            eq: () => q,
            maybeSingle: async () => ({
              data: {
                id: MERCHANT_ID,
                slug: 'orbit-gadgets',
                user_id: ACTOR_ID,
              },
              error: null,
            }),
          };
          return q;
        }
        return {
          insert: async (row: { action: string }) => {
            auditActions.push(row.action);
            return { error: null };
          },
        };
      },
    } as never as SupabaseClient;

    const liveZoneRoutes = new Map<
      string,
      { id: string; pattern: string; script: string | null }
    >();
    let routeSeq = 1;
    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/workers/routes')) {
          if (method === 'GET') {
            return Response.json({
              success: true,
              result: Array.from(liveZoneRoutes.values()),
            });
          }
          if (method === 'POST' && init?.body) {
            const b = JSON.parse(String(init.body)) as {
              pattern: string;
              script: string;
            };
            const id = `cf_route_${routeSeq++}`;
            liveZoneRoutes.set(id, {
              id,
              pattern: b.pattern,
              script: b.script,
            });
            return Response.json({ success: true, result: { id } });
          }
          const delMatch = /\/workers\/routes\/([^/]+)$/.exec(url);
          if (method === 'DELETE' && delMatch?.[1]) {
            liveZoneRoutes.delete(delMatch[1]);
            return Response.json({
              success: true,
              result: { id: delMatch[1] },
            });
          }
        }
        return Response.json({ success: true, result: {} });
      }
    );

    const r2Etags = new Map<string, string>();
    let etagSeq = 1;
    const broker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      saasZoneId: 'f'.repeat(32),
      cloudflareRouteToken: 'saas-route-placeholder',
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: mockFetch as typeof fetch,
      putR2Object: async (key, bytes) => {
        writeLog.push(key);
        r2Objects.set(key, new TextDecoder().decode(bytes));
        r2Etags.set(key, `"etag-${etagSeq++}"`);
      },
      putR2ObjectIfMatch: async (key, bytes, _ct, expectedEtag) => {
        const curEtag = r2Objects.has(key)
          ? (r2Etags.get(key) ?? '"etag-seed"')
          : null;
        if (expectedEtag === null ? curEtag !== null : curEtag !== expectedEtag)
          return false;
        writeLog.push(key);
        r2Objects.set(key, new TextDecoder().decode(bytes));
        r2Etags.set(key, `"etag-${etagSeq++}"`);
        return true;
      },
      getR2Object: async (key) => {
        const val = r2Objects.get(key);
        if (val !== undefined && !r2Etags.has(key)) {
          r2Etags.set(key, `"etag-${etagSeq++}"`);
        }
        return val !== undefined ? new TextEncoder().encode(val) : null;
      },
      getR2ObjectEtag: (key) =>
        r2Objects.has(key) ? (r2Etags.get(key) ?? null) : null,
      deleteR2Object: async (key) => {
        r2Objects.delete(key);
        r2Etags.delete(key);
      },
    });

    const preview = await broker.deployPreviewBuild({
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      claimedRoutes: ['/', '/collections/:category', '/products/:slug'],
      supabase: mockSupabase,
    });
    expect(preview.namespace).toBe('baci-storefront-preview');
    expect(preview.previewOrigin).toMatch(
      /^https:\/\/orbit-gadgets--[a-f0-9]{12}\.baci-preview\.com$/
    );
    expect(r2Objects.has(preview.routingKey)).toBe(true);

    // Mismatched claimedRoutes vs compiled release fails closed
    await expect(
      broker.deployPreviewBuild({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        claimedRoutes: ['/'],
        supabase: mockSupabase,
      })
    ).rejects.toThrow('WFP_RELEASE_ROUTES_MISMATCH');

    const published = await broker.promoteConfirmedRelease({
      action: 'publish',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      customDomain: 'orbit.example',
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
      release,
      claimedRoutes: ['/', '/collections/:category', '/products/:slug'],
      supabase: mockSupabase,
    });
    expect(published.namespace).toBe('baci-storefront-prod');
    expect(published.routingKeys).toEqual([
      'routing/domains/orbit.example.json',
      'routing/slugs/orbit-gadgets.json',
    ]);
    expect(writeLog.indexOf('routing/domains/orbit.example.json')).toBeLessThan(
      writeLog.indexOf('routing/slugs/orbit-gadgets.json')
    );
    expect(Array.from(liveZoneRoutes.values()).map((r) => r.pattern)).toEqual([
      'orbit.example/*',
    ]);

    const rolledBack = await broker.promoteConfirmedRelease({
      action: 'rollback',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release: homeOnlyRelease,
      claimedRoutes: ['/'],
      supabase: mockSupabase,
    });
    expect(rolledBack.routingKeys).toEqual([
      'routing/domains/orbit.example.json',
      'routing/slugs/orbit-gadgets.json',
    ]);
    const domainDescriptor = JSON.parse(
      r2Objects.get('routing/domains/orbit.example.json') ?? '{}'
    ) as { claimedRoutes: string[]; edgeSwitchedAt: string | null };
    expect(domainDescriptor.claimedRoutes).toEqual(['/']);
    expect(domainDescriptor.edgeSwitchedAt).toBe('2026-12-06T00:00:00.000Z');

    // Switching custom domain (already updated in Supabase before promotion) deletes the superseded R2 domain descriptor
    activeCustomDomain = 'orbit-next.example';
    activeSwitchedAt = '2026-12-15T00:00:00Z';
    await broker.promoteConfirmedRelease({
      action: 'publish',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      declaredAssets: [
        {
          assetId: 'hero-banner',
          bytes: heroBytes,
          contentType: 'image/webp',
        },
      ],
      release: heroRelease,
      claimedRoutes: ['/'],
      supabase: mockSupabase,
    });
    // Tampered declared asset bytes for the same compiled release fail closed before upload
    await expect(
      broker.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        declaredAssets: [
          {
            assetId: 'hero-banner',
            bytes: new Uint8Array([9, 9, 9]),
            contentType: 'image/webp',
          },
        ],
        release: heroRelease,
        claimedRoutes: ['/'],
        supabase: mockSupabase,
      })
    ).rejects.toThrow('WFP_ASSET_DIGEST_MISMATCH');
    expect(r2Objects.has('routing/domains/orbit.example.json')).toBe(false);
    expect(r2Objects.has('routing/domains/orbit-next.example.json')).toBe(true);
    expect(Array.from(liveZoneRoutes.values()).map((r) => r.pattern)).toEqual([
      'orbit-next.example/*',
    ]);
    expect(
      Array.from(r2Objects.keys()).some((k) =>
        k.endsWith('/assets/declared/hero-banner')
      )
    ).toBe(true);
    const nextDesc = JSON.parse(
      r2Objects.get('routing/domains/orbit-next.example.json') ?? '{}'
    ) as { edgeSwitchedAt: string | null; previousBuildDigest?: string | null };
    expect(nextDesc.edgeSwitchedAt).toBe('2026-12-15T00:00:00.000Z');
    expect(nextDesc.previousBuildDigest).toBe(homeOnlyRelease.buildDigest);

    expect(auditActions).toEqual([
      'storefront_worker_preview_deploy',
      'storefront_worker_prod_deploy',
      'storefront_worker_rollback',
      'storefront_worker_prod_deploy',
    ]);

    // Unpublish retires slug, custom-domain, and sharded preview R2 descriptors/catalog shards even while custom domain remains configured in Supabase
    r2Objects.set(
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/catalog.json`,
      JSON.stringify({
        merchantId: MERCHANT_ID,
        generation: 1,
        availabilityGeneration: 1,
        shardCount: 2,
      })
    );
    r2Objects.set(
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/shards/shard-0.json`,
      '[]'
    );
    r2Objects.set(
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/shards/shard-1.json`,
      '[]'
    );
    const unpublished = await broker.unpublishProductionRelease({
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      supabase: mockSupabase,
    });
    const previewClientRel = release.assets.clientAssetPath.slice(
      '/_baci/assets/'.length
    );
    const previewCssRel = release.assets.cssAssetPath.slice(
      '/_baci/assets/'.length
    );
    expect(unpublished.retiredKeys).toEqual([
      'routing/domains/orbit-next.example.json',
      `routing/previews/hosts/${buildVersionedPreviewHostLabel('orbit-gadgets', release.buildDigest)}.json`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/shards/shard-0.json`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/shards/shard-1.json`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/catalog.json`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/assets/${previewClientRel}`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/assets/${previewCssRel}`,
      `previews/releases/${MERCHANT_ID}/${release.buildDigest}/assets-manifest.json`,
      `routing/previews/merchants/${MERCHANT_ID}.json`,
      'routing/slugs/orbit-gadgets.json',
    ]);
    expect(
      r2Objects.has(
        `previews/releases/${MERCHANT_ID}/${release.buildDigest}/assets/${previewClientRel}`
      )
    ).toBe(false);
    expect(edgeStateCalls.map((c) => c.p_edge_enabled)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(
      r2Objects.has(
        `previews/releases/${MERCHANT_ID}/${release.buildDigest}/shards/shard-0.json`
      )
    ).toBe(false);
    expect(r2Objects.has('routing/slugs/orbit-gadgets.json')).toBe(false);
    expect(r2Objects.has('routing/domains/orbit-next.example.json')).toBe(
      false
    );
    expect(Array.from(liveZoneRoutes.values())).toEqual([]);

    // Custom-domain promotion without a dedicated CLOUDFLARE_SAAS_ROUTE_TOKEN fails fast before any WfP script upload
    const noRouteTokenCalls: string[] = [];
    const brokerMissingRouteToken = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      saasZoneId: 'f'.repeat(32),
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async (url) => {
        noRouteTokenCalls.push(String(url));
        return Response.json({ success: true, result: {} });
      }) as typeof fetch,
      putR2Object: async (key, bytes) => {
        r2Objects.set(key, new TextDecoder().decode(bytes));
      },
      putR2ObjectIfMatch: async () => true,
      getR2Object: async () => null,
      getR2ObjectEtag: () => null,
      deleteR2Object: async () => undefined,
    });
    await expect(
      brokerMissingRouteToken.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        customDomain: 'orbit-next.example',
        release,
        claimedRoutes: ['/', '/collections/:category', '/products/:slug'],
        supabase: mockSupabase,
      })
    ).rejects.toThrow('MISSING_CLOUDFLARE_SAAS_ROUTE_TOKEN');
    expect(noRouteTokenCalls).toEqual([]);
  });
});
