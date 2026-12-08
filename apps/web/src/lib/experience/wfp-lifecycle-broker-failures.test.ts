// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createWfpExperienceBroker } from './wfp-lifecycle-broker';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';

describe('createWfpExperienceBroker failure and unsigned-CSP guards', () => {
  it('audits R2 unpublish deletion failures, rejects failed custom-domain RPCs, and rejects unsigned CSP banners', async () => {
    const manifest = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    manifest.routes = [{ path: '/', view: 'home' }];
    const homeOnlyRelease = await compileExperienceWorkerRelease({
      manifest,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const auditRows: Array<{ action: string; status: string }> = [];
    const edgeStateTransitions: boolean[] = [];
    const recoveryEvents: string[] = [];
    const makeSupabase = (rpcError: boolean) =>
      ({
        auth: {
          getUser: async () => ({
            data: { user: { id: ACTOR_ID } },
            error: null,
          }),
        },
        rpc: async (fn: string, args?: Record<string, unknown>) => {
          if (fn === 'record_storefront_worker_audit_log') {
            expect(args?.p_changes).not.toHaveProperty('brokerToken');
            auditRows.push({
              action: String(args?.p_action ?? ''),
              status: String(args?.p_status ?? ''),
            });
            return { data: null, error: null };
          }
          if (!rpcError && fn === 'set_storefront_edge_serving_state') {
            if (typeof args?.p_edge_enabled !== 'boolean') {
              return {
                data: null,
                error: { message: 'p_edge_enabled must be boolean' },
              };
            }
            edgeStateTransitions.push(args.p_edge_enabled);
            recoveryEvents.push(`edge:${String(args.p_edge_enabled)}`);
          }
          return rpcError
            ? { data: null, error: { message: 'rpc down' } }
            : {
                data: [
                  {
                    custom_domain: null,
                    edge_enabled: true,
                    edge_switched_at: null,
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
            insert: async (row: { action: string; status: string }) => {
              auditRows.push(row);
              return { error: null };
            },
          };
        },
      }) as never as SupabaseClient;

    const r2Store = new Map<string, Uint8Array>([
      [
        'routing/slugs/orbit-gadgets.json',
        new TextEncoder().encode(
          JSON.stringify({
            merchantId: MERCHANT_ID,
            merchantSlug: 'orbit-gadgets',
            customDomain: 'shop.orbit.example',
          })
        ),
      ],
      [
        'routing/domains/shop.orbit.example.json',
        new TextEncoder().encode(JSON.stringify({ merchantId: MERCHANT_ID })),
      ],
    ]);
    let failFirstDomainDelete = true;
    let failFirstSlugDelete = true;
    const retryableBroker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      putR2Object: async (k, v) => {
        recoveryEvents.push(`put:${k}`);
        r2Store.set(k, v);
      },
      getR2Object: async (k) => r2Store.get(k) ?? null,
      deleteR2Object: async (k) => {
        if (failFirstDomainDelete && k.startsWith('routing/domains/')) {
          failFirstDomainDelete = false;
          throw new Error('R2 domain delete failed');
        }
        if (failFirstSlugDelete && k.startsWith('routing/slugs/')) {
          failFirstSlugDelete = false;
          throw new Error('R2 slug delete failed');
        }
        r2Store.delete(k);
      },
    });
    await expect(
      retryableBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_UNPUBLISH_FAILED');
    expect(r2Store.has('routing/slugs/orbit-gadgets.json')).toBe(true);
    expect(r2Store.has('routing/domains/shop.orbit.example.json')).toBe(true);
    // DB deactivation was rolled back to true on R2 domain-delete failure
    expect(edgeStateTransitions).toEqual([false, true]);
    expect(auditRows).toContainEqual(
      expect.objectContaining({
        action: 'storefront_worker_unpublish',
        status: 'failure',
      })
    );

    // Second attempt: domain delete succeeds, slug delete fails -> already-deleted domain descriptor is restored before DB serving state is re-enabled
    recoveryEvents.length = 0;
    await expect(
      retryableBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_UNPUBLISH_FAILED');
    expect(r2Store.has('routing/domains/shop.orbit.example.json')).toBe(true);
    expect(r2Store.has('routing/slugs/orbit-gadgets.json')).toBe(true);
    expect(recoveryEvents).toEqual([
      'edge:false',
      'put:routing/slugs/orbit-gadgets.json',
      'put:routing/domains/shop.orbit.example.json',
      'edge:true',
    ]);
    expect(edgeStateTransitions).toEqual([false, true, false, true]);
    expect(auditRows).toHaveLength(2);

    const retryResult = await retryableBroker.unpublishProductionRelease({
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      supabase: makeSupabase(false),
    });
    expect(retryResult.retiredKeys).toEqual([
      'routing/domains/shop.orbit.example.json',
      'routing/slugs/orbit-gadgets.json',
    ]);
    expect(edgeStateTransitions).toEqual([false, true, false, true, false]);
    expect(r2Store.size).toBe(0);

    const unsignedBannerRelease = {
      ...homeOnlyRelease,
      workerCode: homeOnlyRelease.workerCode.replace(
        /^\/\*@baci-release:(\{[^\n]*?\})\*\/\n/,
        (_full, json: string) => {
          const parsed = JSON.parse(json) as Record<string, unknown>;
          delete parsed.cspAllowlist;
          return `/*@baci-release:${JSON.stringify(parsed)}*/\n`;
        }
      ),
    };
    await expect(
      retryableBroker.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: unsignedBannerRelease,
        claimedRoutes: ['/'],
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_RELEASE_UNSIGNED_CSP_ALLOWLIST');

    // R2 routing descriptor write failure after WfP upload records a failure audit instead of success
    const routingWriteFailAudits: Array<{ action: string; status: string }> =
      [];
    let failRoutingEtagSeq = 1;
    const failRoutingMap = new Map<string, { b: Uint8Array; etag: string }>();
    const failingRoutingBroker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      saasZoneId: 'f'.repeat(32),
      cloudflareRouteToken: 'saas-route-placeholder',
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      putR2Object: async (k, v) => {
        if (k.startsWith('routing/')) {
          throw new Error('R2 routing write failed');
        }
        failRoutingMap.set(k, { b: v, etag: `"e-${failRoutingEtagSeq++}"` });
      },
      putR2ObjectIfMatch: async (k, v, _ct, expectedEtag) => {
        if (k.startsWith('routing/')) {
          throw new Error('R2 routing write failed');
        }
        const cur = failRoutingMap.get(k)?.etag ?? null;
        if (expectedEtag === null ? cur !== null : cur !== expectedEtag)
          return false;
        failRoutingMap.set(k, { b: v, etag: `"e-${failRoutingEtagSeq++}"` });
        return true;
      },
      getR2Object: async (k) => failRoutingMap.get(k)?.b ?? null,
      getR2ObjectEtag: (k) => failRoutingMap.get(k)?.etag ?? null,
      deleteR2Object: async (k) => {
        failRoutingMap.delete(k);
      },
    });
    const routingAuditSupabase = {
      auth: makeSupabase(false).auth,
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'record_storefront_worker_audit_log') {
          expect(args?.p_changes).not.toHaveProperty('brokerToken');
          routingWriteFailAudits.push({
            action: String(args?.p_action ?? ''),
            status: String(args?.p_status ?? ''),
          });
          return { data: null, error: null };
        }
        return {
          data: [
            {
              custom_domain: 'shop.orbit.example',
              edge_enabled: true,
              edge_switched_at: null,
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
          insert: async (row: { action: string; status: string }) => {
            routingWriteFailAudits.push(row);
            return { error: null };
          },
        };
      },
    } as never as SupabaseClient;
    await expect(
      failingRoutingBroker.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: homeOnlyRelease,
        claimedRoutes: ['/'],
        supabase: routingAuditSupabase,
      })
    ).rejects.toThrow('WFP_ROUTING_WRITE_FAILED');
    expect(routingWriteFailAudits).toEqual([
      expect.objectContaining({
        action: 'storefront_worker_prod_deploy',
        status: 'failure',
      }),
    ]);

    const brokerWithoutR2Read = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      putR2Object: async () => {},
    });
    await expect(
      brokerWithoutR2Read.promoteConfirmedRelease({
        action: 'rollback',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: homeOnlyRelease,
        claimedRoutes: ['/'],
        supabase: makeSupabase(true),
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_LOOKUP_FAILED');

    // Even with no custom domain, promotions and previews require R2 snapshot/delete capabilities so audit failures can roll back
    await expect(
      brokerWithoutR2Read.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: homeOnlyRelease,
        claimedRoutes: ['/'],
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');

    // Preview deploy and production promotion reject storage ports lacking ETag CAS (putR2ObjectIfMatch / getR2ObjectEtag) before any Cloudflare upload
    let cfCalledWithoutCas = false;
    const brokerWithoutCas = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () => {
        cfCalledWithoutCas = true;
        return Response.json({ success: true, result: {} });
      }) as typeof fetch,
      putR2Object: async () => {},
      getR2Object: async () => null,
      deleteR2Object: async () => {},
    });
    await expect(
      brokerWithoutCas.deployPreviewBuild({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: homeOnlyRelease,
        claimedRoutes: ['/'],
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_PREVIEW_GRANT_CAS_REQUIRED');
    await expect(
      brokerWithoutCas.promoteConfirmedRelease({
        action: 'publish',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release: homeOnlyRelease,
        claimedRoutes: ['/'],
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_PROMOTION_CAS_REQUIRED');
    expect(cfCalledWithoutCas).toBe(false);

    // Unpublish restores deleted R2 descriptors if the final storefront_worker_unpublish audit insert fails
    r2Store.set(
      'routing/slugs/orbit-gadgets.json',
      new TextEncoder().encode(
        JSON.stringify({
          merchantId: MERCHANT_ID,
          merchantSlug: 'orbit-gadgets',
          customDomain: 'shop.orbit.example',
        })
      )
    );
    r2Store.set(
      'routing/domains/shop.orbit.example.json',
      new TextEncoder().encode(JSON.stringify({ merchantId: MERCHANT_ID }))
    );
    const failingAuditUnpublishSupabase = {
      auth: makeSupabase(false).auth,
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        if (fn === 'record_storefront_worker_audit_log') {
          return { data: null, error: { message: 'audit down' } };
        }
        return makeSupabase(false).rpc(fn, args);
      },
      from: (table: string) => {
        if (table === 'merchants') return makeSupabase(false).from('merchants');
        return { select: undefined };
      },
    } as never as SupabaseClient;
    await expect(
      retryableBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: failingAuditUnpublishSupabase,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(r2Store.has('routing/slugs/orbit-gadgets.json')).toBe(true);
    expect(r2Store.has('routing/domains/shop.orbit.example.json')).toBe(true);

    // Restores preview JS, CSS, and declared binary assets with their exact original Content-Type metadata when unpublish rolls back
    const previewDigest = 'c'.repeat(64);
    const previewBase = `previews/releases/${MERCHANT_ID.toLowerCase()}/${previewDigest}`;
    const previewTypes = new Map<string, string>();
    const previewBytes = new Map<string, Uint8Array>();
    const seedPreview = (
      k: string,
      textOrBytes: string | Uint8Array,
      ct: string
    ) => {
      previewBytes.set(
        k,
        typeof textOrBytes === 'string'
          ? new TextEncoder().encode(textOrBytes)
          : textOrBytes
      );
      previewTypes.set(k, ct);
    };
    const jsKey = `${previewBase}/assets/client.111111111111.js`;
    const cssKey = `${previewBase}/assets/styles.222222222222.css`;
    const pngKey = `${previewBase}/assets/declared/hero-banner`;
    const fontKey = `${previewBase}/assets/declared/brand-sans`;
    seedPreview(
      'routing/slugs/orbit-gadgets.json',
      JSON.stringify({
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
      }),
      'application/json; charset=utf-8'
    );
    seedPreview(
      `routing/previews/merchants/${MERCHANT_ID.toLowerCase()}.json`,
      JSON.stringify({
        merchantId: MERCHANT_ID,
        activeDigests: [previewDigest],
      }),
      'application/json; charset=utf-8'
    );
    seedPreview(
      `routing/previews/hosts/orbit-gadgets--${previewDigest.slice(0, 12)}.json`,
      JSON.stringify({ merchantId: MERCHANT_ID }),
      'application/json; charset=utf-8'
    );
    seedPreview(
      `${previewBase}/catalog.json`,
      JSON.stringify({ shardCount: 0 }),
      'application/json; charset=utf-8'
    );
    seedPreview(
      jsKey,
      'export default 1;',
      'application/javascript; charset=utf-8'
    );
    seedPreview(cssKey, 'body{margin:0}', 'text/css; charset=utf-8');
    seedPreview(
      pngKey,
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]),
      'image/png'
    );
    seedPreview(fontKey, new TextEncoder().encode('wOF2font'), 'font/woff2');
    seedPreview(
      `${previewBase}/assets-manifest.json`,
      JSON.stringify({
        assetKeys: [jsKey, cssKey, pngKey, fontKey],
        assets: [
          { key: jsKey, contentType: 'application/javascript; charset=utf-8' },
          { key: cssKey, contentType: 'text/css; charset=utf-8' },
          { key: pngKey, contentType: 'image/png' },
          { key: fontKey, contentType: 'font/woff2' },
        ],
      }),
      'application/json; charset=utf-8'
    );
    const previewRestoreTypes = new Map<string, string>();
    const previewRollbackBroker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      putR2Object: async (k, v, ct) => {
        previewBytes.set(k, v);
        previewTypes.set(k, ct);
        previewRestoreTypes.set(k, ct);
      },
      getR2Object: async (k) => previewBytes.get(k) ?? null,
      deleteR2Object: async (k) => {
        previewBytes.delete(k);
        previewTypes.delete(k);
      },
    });
    await expect(
      previewRollbackBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: failingAuditUnpublishSupabase,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(previewRestoreTypes.get(jsKey)).toBe(
      'application/javascript; charset=utf-8'
    );
    expect(previewRestoreTypes.get(cssKey)).toBe('text/css; charset=utf-8');
    expect(previewRestoreTypes.get(pngKey)).toBe('image/png');
    expect(previewRestoreTypes.get(fontKey)).toBe('font/woff2');

    // Reports WFP_UNPUBLISH_ROLLBACK_INCOMPLETE listing failed keys, writes durable reconciliation/unpublish/* marker, and keeps DB disabled when R2 restore fails
    const transitionsBeforeIncomplete = edgeStateTransitions.length;
    const failingRestoreBroker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      putR2Object: async (k, v) => {
        if (k === 'routing/domains/shop.orbit.example.json') {
          throw new Error('restore write failed');
        }
        r2Store.set(k, v);
      },
      getR2Object: async (k) => r2Store.get(k) ?? null,
      deleteR2Object: async (k) => {
        r2Store.delete(k);
      },
    });
    await expect(
      failingRestoreBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: failingAuditUnpublishSupabase,
      })
    ).rejects.toThrow(
      'WFP_UNPUBLISH_ROLLBACK_INCOMPLETE:routing/domains/shop.orbit.example.json'
    );
    expect(edgeStateTransitions.slice(transitionsBeforeIncomplete)).toEqual([
      false,
    ]);
    const reconKey = `reconciliation/unpublish/${MERCHANT_ID}/orbit-gadgets.json`;
    expect(r2Store.has(reconKey)).toBe(true);
    const reconJson = JSON.parse(
      new TextDecoder().decode(r2Store.get(reconKey))
    ) as { failedRestoreKeys: string[]; reason: string };
    expect(reconJson.failedRestoreKeys).toEqual([
      'routing/domains/shop.orbit.example.json',
    ]);
    expect(reconJson.reason).toBe('WFP_AUDIT_LOG_WRITE_FAILED');

    // Custom-domain route detach failure after R2 retirement writes reconciliation/unpublish-routes/* and retries cleanly on subsequent unpublish even after R2 descriptors were already retired
    const routeStore = new Map<string, Uint8Array>([
      [
        'routing/slugs/orbit-gadgets.json',
        new TextEncoder().encode(
          JSON.stringify({
            merchantId: MERCHANT_ID,
            merchantSlug: 'orbit-gadgets',
            customDomain: 'retired-later.example',
          })
        ),
      ],
      [
        'routing/domains/retired-later.example.json',
        new TextEncoder().encode(JSON.stringify({ merchantId: MERCHANT_ID })),
      ],
    ]);
    const deletedRouteIds: string[] = [];
    let failNextRouteDelete = true;
    const saasZoneId = '33333333333333333333333333333333';
    const routeDetachBroker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      saasZoneId,
      cloudflareRouteToken: 'saas-route-placeholder',
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      fetchImpl: (async (url, init) => {
        const method = init?.method ?? 'GET';
        if (String(url).includes(`/zones/${saasZoneId}/workers/routes`)) {
          if (method === 'GET') {
            return Response.json({
              success: true,
              result: [
                {
                  id: 'route-retired-1',
                  pattern: 'retired-later.example/*',
                  script: 'baci-storefront-dispatch',
                },
              ],
            });
          }
          if (method === 'DELETE') {
            if (failNextRouteDelete) {
              failNextRouteDelete = false;
              return Response.json(
                { success: false, errors: [{ message: 'cf api 503' }] },
                { status: 503 }
              );
            }
            deletedRouteIds.push(String(url).split('/').pop() ?? '');
            return Response.json({
              success: true,
              result: { id: 'route-retired-1' },
            });
          }
        }
        return Response.json({ success: true, result: {} });
      }) as typeof fetch,
      putR2Object: async (k, v) => {
        routeStore.set(k, v);
      },
      getR2Object: async (k) => routeStore.get(k) ?? null,
      deleteR2Object: async (k) => {
        routeStore.delete(k);
      },
    });
    const routeReconKey = `reconciliation/unpublish-routes/${MERCHANT_ID}/orbit-gadgets.json`;
    await expect(
      routeDetachBroker.unpublishProductionRelease({
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        supabase: makeSupabase(false),
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_ROUTE_DELETE_FAILED');
    expect(routeStore.has('routing/slugs/orbit-gadgets.json')).toBe(false);
    expect(routeStore.has('routing/domains/retired-later.example.json')).toBe(
      false
    );
    expect(routeStore.has(routeReconKey)).toBe(true);

    // Retry succeeds using persisted reconciliation/unpublish-routes/* marker even after R2 descriptors were already deleted
    await routeDetachBroker.unpublishProductionRelease({
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      supabase: makeSupabase(false),
    });
    expect(deletedRouteIds).toEqual(['route-retired-1']);
    expect(routeStore.has(routeReconKey)).toBe(false);
  });
});
