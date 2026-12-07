import { overlayRevealsOmittedPurchasableVariant } from './catalog-compaction';
import {
  applyAvailabilityOverlayToEnvelope,
  sanitizePublicCatalogEnvelope,
} from './catalog-overlay';
import {
  type PreviewCatalogBucketLike,
  queryStagedPreviewCatalogFromR2,
} from './preview-catalog';
import {
  ALLOWED_PRODUCT_PARAMS,
  ALLOWED_SEARCH_PARAMS,
  callAnonSupabaseRpc,
  emptyCatalogFallback,
  extractEnvelopeProductIds,
  isValidTenantUuid,
  outboundJsonResponse as jsonResponse,
  normalizeQueryKey,
  readBoundedResponseJson,
} from './supabase-rpc';

export interface OutboundExtendedEnv extends Omit<Env, 'RELEASE_ASSETS'> {
  RELEASE_ASSETS?: PreviewCatalogBucketLike;
  SUPABASE_ANON_KEY?: string;
  merchantId?: string;
  merchantSlug?: string;
  isPreview?: boolean | string | number;
  buildDigest?: string;
}

export default {
  async fetch(
    request: Request,
    env: OutboundExtendedEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    const method = request.method.toUpperCase();
    const trustedMerchantId = env.merchantId?.trim() ?? '';
    const trustedMerchantSlug = env.merchantSlug?.trim() ?? '';
    const isPreviewMode =
      env.isPreview === true ||
      env.isPreview === 'true' ||
      env.isPreview === '1' ||
      env.isPreview === 1;
    const trustedBuildDigest =
      typeof env.buildDigest === 'string' &&
      /^[a-f0-9]{64}$/i.test(env.buildDigest)
        ? env.buildDigest.toLowerCase()
        : '';
    if (
      !isValidTenantUuid(trustedMerchantId) ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(trustedMerchantSlug) ||
      (isPreviewMode && !trustedBuildDigest)
    ) {
      return jsonResponse(method, { error: 'Invalid tenant binding' }, 500);
    }

    const url = new URL(request.url);
    if (
      (method !== 'GET' && method !== 'HEAD') ||
      url.origin !== 'https://catalog.baci.internal' ||
      (url.pathname !== '/v1/search' && url.pathname !== '/v1/product')
    ) {
      return jsonResponse(
        method,
        { error: 'Egress endpoint or method denied' },
        403
      );
    }

    const isSearch = url.pathname === '/v1/search';
    const normalizedParams = normalizeQueryKey(
      url.searchParams,
      isSearch ? ALLOWED_SEARCH_PARAMS : ALLOWED_PRODUCT_PARAMS
    );

    const catIdParam = normalizedParams.get('categoryId');
    if (catIdParam && !isValidTenantUuid(catIdParam)) {
      return jsonResponse(
        method,
        emptyCatalogFallback(trustedMerchantId, isSearch),
        200
      );
    }
    const prodIdParam = normalizedParams.get('productId');
    if (!isSearch && prodIdParam && !isValidTenantUuid(prodIdParam)) {
      return jsonResponse(
        method,
        emptyCatalogFallback(trustedMerchantId, false),
        200
      );
    }

    try {
      const rpc = (fn: string, args: Record<string, unknown>) =>
        callAnonSupabaseRpc(
          env.SUPABASE_URL,
          env.SUPABASE_ANON_KEY,
          fn,
          args,
          request.signal
        );

      const genRaw = (await rpc('get_edge_storefront_availability', {
        p_merchant_id: trustedMerchantId,
        p_product_ids: [],
      })) as { generation?: unknown; availabilityGeneration?: unknown } | null;

      const rawStructGen =
        typeof genRaw?.generation === 'number' ? genRaw.generation : 1;
      const structureGen = rawStructGen > 0 ? rawStructGen : 1;
      const liveAvailGen =
        typeof genRaw?.availabilityGeneration === 'number' &&
        genRaw.availabilityGeneration > 0
          ? genRaw.availabilityGeneration
          : 1;

      // Bypass Cache API for preview requests so same-digest preview catalog refreshes in R2
      // are immediately visible without stale generation=1 Cache API HITs.
      const cache = caches.default;
      const cacheKeyUrl = `https://cache.baci.internal/prod/catalog/${trustedMerchantId}/s/${structureGen}${url.pathname}?${normalizedParams.toString()}`;
      const cacheKey = new Request(cacheKeyUrl, { method: 'GET' });
      if (!isPreviewMode) {
        try {
          const cachedRes = await cache.match(cacheKey);
          if (cachedRes) {
            const cachedEnvelope = sanitizePublicCatalogEnvelope(
              await readBoundedResponseJson(cachedRes),
              isSearch ? 'search' : 'product',
              { expectedMerchantId: trustedMerchantId }
            );
            const cachedAvailGen =
              typeof cachedEnvelope.availabilityGeneration === 'number'
                ? cachedEnvelope.availabilityGeneration
                : 0;
            if (cachedAvailGen === liveAvailGen) {
              return jsonResponse(method, cachedEnvelope, 200, {
                'x-baci-edge-cache': 'HIT',
              });
            }
            const productIds = extractEnvelopeProductIds(cachedEnvelope);
            if (productIds.length > 0) {
              const overlayRaw = (await rpc(
                'get_edge_storefront_availability',
                {
                  p_merchant_id: trustedMerchantId,
                  p_product_ids: productIds,
                }
              )) as {
                generation?: unknown;
                availabilityGeneration?: unknown;
              } | null;
              const cachedStructGen =
                typeof cachedEnvelope.generation === 'number'
                  ? cachedEnvelope.generation
                  : structureGen;
              const overlayStructGen =
                typeof overlayRaw?.generation === 'number'
                  ? overlayRaw.generation
                  : cachedStructGen;
              const overlayAvailGen =
                typeof overlayRaw?.availabilityGeneration === 'number'
                  ? overlayRaw.availabilityGeneration
                  : -1;
              if (
                overlayStructGen === cachedStructGen &&
                overlayAvailGen >= liveAvailGen &&
                !overlayRevealsOmittedPurchasableVariant(
                  cachedEnvelope,
                  overlayRaw
                )
              ) {
                const overlaid = sanitizePublicCatalogEnvelope(
                  applyAvailabilityOverlayToEnvelope(
                    cachedEnvelope,
                    overlayRaw
                  ),
                  isSearch ? 'search' : 'product',
                  { expectedMerchantId: trustedMerchantId }
                );
                return jsonResponse(method, overlaid, 200, {
                  'x-baci-edge-cache': 'OVERLAY',
                });
              }
            }
          }
        } catch {
          // Degrade Cache API / corrupt cached body / overlay errors to a clean live MISS.
        }
      }

      const limitNum = Number(normalizedParams.get('limit') ?? '24');
      const pageNum = Number(normalizedParams.get('page') ?? '1');
      if (isSearch && Number.isFinite(pageNum) && Math.trunc(pageNum) > 200) {
        return jsonResponse(
          method,
          {
            merchantId: trustedMerchantId,
            generation: structureGen,
            availabilityGeneration: liveAvailGen,
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          },
          200
        );
      }
      const stagedPreview = isPreviewMode
        ? await queryStagedPreviewCatalogFromR2({
            bucket: env.RELEASE_ASSETS,
            merchantId: trustedMerchantId,
            buildDigest: trustedBuildDigest,
            isSearch,
            normalizedParams,
          })
        : null;
      if (isPreviewMode && rawStructGen <= 0 && !stagedPreview) {
        throw new Error('PREVIEW_CATALOG_SNAPSHOT_UNAVAILABLE');
      }

      const rpcData =
        stagedPreview ??
        (isSearch
          ? await rpc('search_edge_storefront_catalog', {
              p_merchant_id: trustedMerchantId,
              p_query: normalizedParams.get('q') ?? null,
              p_category_slug: normalizedParams.get('category') ?? null,
              p_category_id: catIdParam ?? null,
              p_brand: normalizedParams.get('brand') ?? null,
              p_condition: normalizedParams.get('condition') ?? null,
              p_limit: Number.isFinite(limitNum)
                ? Math.min(Math.max(Math.trunc(limitNum), 1), 48)
                : 24,
              p_page: Number.isFinite(pageNum)
                ? Math.min(Math.max(Math.trunc(pageNum), 1), 200)
                : 1,
            })
          : await rpc('get_edge_storefront_product', {
              p_merchant_id: trustedMerchantId,
              p_product_slug: normalizedParams.get('productSlug') ?? null,
              p_product_id: prodIdParam ?? null,
              p_sku: normalizedParams.get('sku') ?? null,
              p_category_slug: normalizedParams.get('category') ?? null,
              p_category_id: catIdParam ?? null,
            }));

      const preferredSku = normalizedParams.get('sku');
      const preferredVariantId = normalizedParams.get('variantId');
      const cleanEnvelope = sanitizePublicCatalogEnvelope(
        rpcData,
        isSearch ? 'search' : 'product',
        {
          expectedMerchantId: trustedMerchantId,
          preferredSku,
          preferredVariantId,
        }
      );
      if (!isPreviewMode) {
        const writeGen =
          typeof cleanEnvelope.generation === 'number'
            ? cleanEnvelope.generation
            : structureGen;
        const writeKey =
          writeGen === structureGen
            ? cacheKey
            : new Request(
                `https://cache.baci.internal/prod/catalog/${trustedMerchantId}/s/${writeGen}${url.pathname}?${normalizedParams.toString()}`,
                { method: 'GET' }
              );
        ctx.waitUntil(
          cache
            .put(
              writeKey,
              new Response(JSON.stringify(cleanEnvelope), {
                status: 200,
                headers: {
                  'content-type': 'application/json; charset=utf-8',
                  'cache-control': 'public, max-age=300',
                },
              })
            )
            .catch(() => undefined)
        );
      }
      return jsonResponse(method, cleanEnvelope, 200, {
        'x-baci-edge-cache': 'MISS',
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'outbound_catalog_error',
          merchantId: trustedMerchantId,
          pathname: url.pathname,
          error: err instanceof Error ? err.message : 'unknown_error',
        })
      );
      return jsonResponse(method, { error: 'Catalog unavailable' }, 502);
    }
  },
} satisfies ExportedHandler<OutboundExtendedEnv>;
