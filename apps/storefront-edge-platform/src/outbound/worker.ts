import {
  buildOutboundCatalogCacheKeyUrl,
  cachedEnvelopeSatisfiesPreferredVariant,
  overlayRevealsOmittedPurchasableVariant,
} from './catalog-compaction';
import {
  applyAvailabilityOverlayToEnvelope,
  sanitizePublicCatalogEnvelope,
} from './catalog-overlay';
import { buildOutOfRangeSearchEnvelope } from './out-of-range-search';
import {
  type PreviewCatalogBucketLike,
  queryStagedPreviewCatalogFromR2,
} from './preview-catalog';
import {
  ALLOWED_PRODUCT_PARAMS,
  ALLOWED_SEARCH_PARAMS,
  callAnonSupabaseRpc,
  emptyCatalogFallback,
  emptyUnpublishedCatalog,
  extractEnvelopeProductIds,
  isValidTenantUuid,
  outboundJsonResponse as jsonResponse,
  normalizeQueryKey,
  type OutboundTenantParameters,
  readBoundedResponseJson,
  resolveTrustedOutboundTenantBinding,
} from './supabase-rpc';

export interface OutboundExtendedEnv
  extends Omit<Env, 'RELEASE_ASSETS'>,
    OutboundTenantParameters {
  RELEASE_ASSETS?: PreviewCatalogBucketLike;
  SUPABASE_ANON_KEY?: string;
}

export default {
  async fetch(
    request: Request,
    env: OutboundExtendedEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    const method = request.method.toUpperCase();
    const tenantBinding = resolveTrustedOutboundTenantBinding(
      env,
      (ctx as { props?: unknown }).props
    );
    if (!tenantBinding)
      return jsonResponse(method, { error: 'Invalid tenant binding' }, 500);
    const { trustedMerchantId, isPreviewMode, trustedBuildDigest } =
      tenantBinding;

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
    const prodIdParam = normalizedParams.get('productId');
    if (
      (catIdParam && !isValidTenantUuid(catIdParam)) ||
      (!isSearch && prodIdParam && !isValidTenantUuid(prodIdParam))
    ) {
      return jsonResponse(
        method,
        emptyCatalogFallback(trustedMerchantId, isSearch),
        200
      );
    }

    try {
      const limitNum = Number(normalizedParams.get('limit') ?? '24');
      const pageNum = Number(normalizedParams.get('page') ?? '1');
      const isPageOutOfRange =
        isSearch && Number.isFinite(pageNum) && Math.trunc(pageNum) > 200;
      const envelopeKind = isSearch ? 'search' : 'product';
      const sanitizeOpts = {
        expectedMerchantId: trustedMerchantId,
        preferredSku: normalizedParams.get('sku'),
        preferredVariantId: normalizedParams.get('variantId'),
      };
      if (isPreviewMode) {
        const stagedPreview = await queryStagedPreviewCatalogFromR2({
          bucket: env.RELEASE_ASSETS,
          merchantId: trustedMerchantId,
          buildDigest: trustedBuildDigest,
          isSearch,
          normalizedParams,
        });
        if (!stagedPreview)
          throw new Error('PREVIEW_CATALOG_SNAPSHOT_UNAVAILABLE');
        const body = isPageOutOfRange
          ? buildOutOfRangeSearchEnvelope(trustedMerchantId, 1, 1)
          : sanitizePublicCatalogEnvelope(
              stagedPreview,
              envelopeKind,
              sanitizeOpts
            );
        return jsonResponse(method, body, 200, {
          'x-baci-edge-cache': 'PREVIEW-R2',
        });
      }

      const rpc = (fn: string, args: Record<string, unknown>) =>
        callAnonSupabaseRpc(
          env.SUPABASE_URL,
          env.SUPABASE_ANON_KEY,
          fn,
          args,
          request.signal
        );
      // Intentional fail-closed posture: `get_edge_storefront_availability` (p_product_ids: [])
      // executes ahead of `caches.default` as both the O(1) structural-generation cache-key
      // resolver and the 5s unpublish/suspension revocation gate (returning 502 on RPC outage
      // rather than serving potentially revoked 300s cached envelopes, while HIT/OVERLAY avoid
      // full catalog/product SQL queries).
      const genRaw = (await rpc('get_edge_storefront_availability', {
        p_merchant_id: trustedMerchantId,
        p_product_ids: [],
      })) as { generation?: unknown; availabilityGeneration?: unknown } | null;
      const isFiniteNum = (v: unknown): v is number =>
        typeof v === 'number' && Number.isFinite(v);
      const numOr = (v: unknown, fb: number) => (isFiniteNum(v) ? v : fb);
      if (
        !genRaw ||
        typeof genRaw !== 'object' ||
        Array.isArray(genRaw) ||
        !isFiniteNum(genRaw.generation) ||
        !isFiniteNum(genRaw.availabilityGeneration)
      )
        throw new Error('INVALID_AVAILABILITY_ENVELOPE');
      const { generation: structureGen, availabilityGeneration: liveAvailGen } =
        genRaw;
      if (structureGen <= 0 || liveAvailGen <= 0) {
        return jsonResponse(
          method,
          emptyUnpublishedCatalog(trustedMerchantId, isSearch),
          200,
          { 'x-baci-edge-cache': 'UNPUBLISHED' }
        );
      }
      if (isPageOutOfRange) {
        const outEnv = buildOutOfRangeSearchEnvelope(
          trustedMerchantId,
          structureGen,
          liveAvailGen
        );
        return jsonResponse(method, outEnv, 200);
      }
      const cache = caches.default;
      const makeCacheKey = (gen: number) =>
        new Request(
          buildOutboundCatalogCacheKeyUrl({
            merchantId: trustedMerchantId,
            structureGen: gen,
            pathname: url.pathname,
            normalizedParams,
            isSearch,
            preferred: sanitizeOpts,
          }),
          { method: 'GET' }
        );
      const cacheKey = makeCacheKey(structureGen);
      try {
        const cachedRes = await cache.match(cacheKey);
        if (cachedRes) {
          const cachedEnvelope = sanitizePublicCatalogEnvelope(
            await readBoundedResponseJson(cachedRes),
            envelopeKind,
            sanitizeOpts
          );
          const hasPref = cachedEnvelopeSatisfiesPreferredVariant(
            cachedEnvelope,
            sanitizeOpts
          );
          if (
            hasPref &&
            numOr(cachedEnvelope.availabilityGeneration, 0) === liveAvailGen
          )
            return jsonResponse(method, cachedEnvelope, 200, {
              'x-baci-edge-cache': 'HIT',
            });
          const productIds = hasPref
            ? extractEnvelopeProductIds(cachedEnvelope)
            : [];
          if (productIds.length > 0) {
            const overlayRaw = (await rpc('get_edge_storefront_availability', {
              p_merchant_id: trustedMerchantId,
              p_product_ids: productIds,
            })) as {
              generation?: unknown;
              availabilityGeneration?: unknown;
            } | null;
            const cachedStructGen = numOr(
              cachedEnvelope.generation,
              structureGen
            );
            const overlayStructGen = numOr(overlayRaw?.generation, -1);
            const overlayAvailGen = numOr(
              overlayRaw?.availabilityGeneration,
              -1
            );
            if (
              overlayStructGen === cachedStructGen &&
              overlayAvailGen >= liveAvailGen &&
              !overlayRevealsOmittedPurchasableVariant(
                cachedEnvelope,
                overlayRaw
              )
            ) {
              const overlaid = sanitizePublicCatalogEnvelope(
                applyAvailabilityOverlayToEnvelope(cachedEnvelope, overlayRaw),
                envelopeKind,
                sanitizeOpts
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

      const rpcData = isSearch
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
          });

      const clean = sanitizePublicCatalogEnvelope(
        rpcData,
        envelopeKind,
        sanitizeOpts
      );
      const writeGen =
        typeof clean.generation === 'number' ? clean.generation : structureGen;
      const writeKey =
        writeGen === structureGen ? cacheKey : makeCacheKey(writeGen);
      const cacheInit = {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=300',
        },
      };
      ctx.waitUntil(
        cache
          .put(writeKey, new Response(JSON.stringify(clean), cacheInit))
          .catch(() => undefined)
      );
      return jsonResponse(method, clean, 200, { 'x-baci-edge-cache': 'MISS' });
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
