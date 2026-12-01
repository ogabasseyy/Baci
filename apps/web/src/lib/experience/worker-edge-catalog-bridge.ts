import type { SupabaseClient } from '@supabase/supabase-js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TrustedWorkerCatalogContext {
  merchantId: string;
  anonClient: SupabaseClient;
}

function parsePositiveInt(
  raw: string | null,
  fallback: number,
  max: number
): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function parseOptionalUuid(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

/**
 * Executes Outbound Worker catalog fetches from a zero-binding User Worker isolate
 * against the SECURITY INVOKER anon catalog RPCs, pinning p_merchant_id to the
 * server-resolved tenant and ignoring any untrusted caller tenant hints.
 */
export async function handleWorkerEdgeCatalogOutbound(
  request: Request,
  trusted: TrustedWorkerCatalogContext
): Promise<Response> {
  if (!UUID_RE.test(trusted.merchantId)) {
    return Response.json(
      { error: 'Invalid tenant binding' },
      { status: 500, headers: { 'cache-control': 'no-store' } }
    );
  }
  const url = new URL(request.url);
  if (
    (request.method !== 'GET' && request.method !== 'HEAD') ||
    url.origin !== 'https://catalog.baci.internal' ||
    (url.pathname !== '/v1/search' && url.pathname !== '/v1/product')
  ) {
    return Response.json(
      { error: 'Egress endpoint or method denied' },
      { status: 403, headers: { 'cache-control': 'no-store' } }
    );
  }

  if (url.pathname === '/v1/search') {
    const categoryId = parseOptionalUuid(url.searchParams.get('categoryId'));
    if (url.searchParams.get('categoryId') && !categoryId) {
      return Response.json(
        {
          merchantId: trusted.merchantId,
          generation: 0,
          availabilityGeneration: 0,
          title: 'Category Not Found',
          categoryExists: false,
          products: [],
          facets: { brands: [], conditions: [], totalMatches: 0 },
        },
        { status: 200, headers: { 'cache-control': 'no-store' } }
      );
    }
    const rpcResult = await trusted.anonClient.rpc(
      'search_edge_storefront_catalog',
      {
        p_merchant_id: trusted.merchantId,
        p_query: url.searchParams.get('q') || null,
        p_category_slug: url.searchParams.get('category') || null,
        p_category_id: categoryId,
        p_brand: url.searchParams.get('brand') || null,
        p_condition: url.searchParams.get('condition') || null,
        p_limit: parsePositiveInt(url.searchParams.get('limit'), 24, 48),
        p_page: parsePositiveInt(url.searchParams.get('page'), 1, 200),
      }
    );
    if (rpcResult.error || !rpcResult.data) {
      return Response.json(
        { error: 'Catalog search unavailable' },
        { status: 502, headers: { 'cache-control': 'no-store' } }
      );
    }
    return new Response(
      request.method === 'HEAD' ? null : JSON.stringify(rpcResult.data),
      {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-baci-tenant': trusted.merchantId,
        },
      }
    );
  }

  const productId = parseOptionalUuid(url.searchParams.get('productId'));
  const categoryId = parseOptionalUuid(url.searchParams.get('categoryId'));
  if (
    (url.searchParams.get('productId') && !productId) ||
    (url.searchParams.get('categoryId') && !categoryId)
  ) {
    return Response.json(
      {
        merchantId: trusted.merchantId,
        generation: 0,
        availabilityGeneration: 0,
        product: null,
      },
      { status: 200, headers: { 'cache-control': 'no-store' } }
    );
  }
  const rpcResult = await trusted.anonClient.rpc(
    'get_edge_storefront_product',
    {
      p_merchant_id: trusted.merchantId,
      p_product_slug: url.searchParams.get('productSlug') || null,
      p_product_id: productId,
      p_sku: url.searchParams.get('sku') || null,
      p_category_slug: url.searchParams.get('category') || null,
      p_category_id: categoryId,
    }
  );
  if (rpcResult.error || !rpcResult.data) {
    return Response.json(
      { error: 'Product lookup unavailable' },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    );
  }
  return new Response(
    request.method === 'HEAD' ? null : JSON.stringify(rpcResult.data),
    {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-baci-tenant': trusted.merchantId,
      },
    }
  );
}
