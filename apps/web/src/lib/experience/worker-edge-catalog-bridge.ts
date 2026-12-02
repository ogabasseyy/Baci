import type { SupabaseClient } from '@supabase/supabase-js';
import {
  workerCatalogUuidSchema,
  workerEdgeCatalogProductQuerySchema,
  workerEdgeCatalogSearchQuerySchema,
} from '@/schemas/experience-worker-edge-catalog';
import {
  boundWorkerCatalogProductPayload,
  boundWorkerCatalogSearchPayload,
} from './bound-worker-catalog-payload';

export interface TrustedWorkerCatalogContext {
  merchantId: string;
  anonClient: SupabaseClient;
  signal?: AbortSignal;
}

function attachAbortSignal<T>(query: T, signal?: AbortSignal): T {
  if (
    signal &&
    query &&
    typeof query === 'object' &&
    typeof (query as { abortSignal?: unknown }).abortSignal === 'function'
  ) {
    return (
      query as unknown as { abortSignal: (s: AbortSignal) => T }
    ).abortSignal(signal);
  }
  return query;
}

function respondCatalogJson(
  request: Request,
  payload: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(
    request.method === 'HEAD' ? null : JSON.stringify(payload),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...extraHeaders,
      },
    }
  );
}

function rawSearchParams(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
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
  if (!workerCatalogUuidSchema.safeParse(trusted.merchantId).success) {
    return respondCatalogJson(
      request,
      { error: 'Invalid tenant binding' },
      500
    );
  }
  const url = new URL(request.url);
  if (
    (request.method !== 'GET' && request.method !== 'HEAD') ||
    url.origin !== 'https://catalog.baci.internal' ||
    (url.pathname !== '/v1/search' && url.pathname !== '/v1/product')
  ) {
    return respondCatalogJson(
      request,
      { error: 'Egress endpoint or method denied' },
      403
    );
  }

  if (url.pathname === '/v1/search') {
    const parsedQuery = workerEdgeCatalogSearchQuerySchema.safeParse(
      rawSearchParams(url.searchParams)
    );
    if (!parsedQuery.success) {
      return respondCatalogJson(
        request,
        { error: 'Invalid catalog search parameters' },
        400
      );
    }
    const q = parsedQuery.data;
    const validCategoryId = q.categoryId
      ? workerCatalogUuidSchema.safeParse(q.categoryId)
      : null;
    // Intentional True-404 wire contract: loadDeclaredRouteCatalog maps !upstream.ok to 502
    // and categoryExists:false to customer-facing HTTP 404 on non-UUID route segments.
    if (validCategoryId && !validCategoryId.success) {
      return respondCatalogJson(
        request,
        {
          merchantId: trusted.merchantId,
          generation: 0,
          availabilityGeneration: 0,
          title: 'Category Not Found',
          categoryExists: false,
          products: [],
          facets: { brands: [], conditions: [], totalMatches: 0 },
        },
        200
      );
    }
    const signal = trusted.signal ?? request.signal;
    if (signal?.aborted) {
      return respondCatalogJson(
        request,
        { error: 'Catalog search aborted' },
        503
      );
    }
    const rpcResult = await attachAbortSignal(
      trusted.anonClient.rpc('search_edge_storefront_catalog', {
        p_merchant_id: trusted.merchantId,
        p_query: q.q,
        p_category_slug: q.category,
        p_category_id: validCategoryId?.data ?? null,
        p_brand: q.brand,
        p_condition: q.condition,
        p_limit: q.limit,
        p_page: q.page,
      }),
      signal
    );
    if (rpcResult.error || !rpcResult.data) {
      return respondCatalogJson(
        request,
        { error: 'Catalog search unavailable' },
        502
      );
    }
    try {
      return respondCatalogJson(
        request,
        boundWorkerCatalogSearchPayload(rpcResult.data),
        200
      );
    } catch {
      return respondCatalogJson(
        request,
        { error: 'Catalog search payload exceeded safety budget' },
        502
      );
    }
  }

  const parsedProduct = workerEdgeCatalogProductQuerySchema.safeParse(
    rawSearchParams(url.searchParams)
  );
  if (!parsedProduct.success) {
    return respondCatalogJson(
      request,
      { error: 'Invalid product lookup parameters' },
      400
    );
  }
  const p = parsedProduct.data;
  const validProductId = p.productId
    ? workerCatalogUuidSchema.safeParse(p.productId)
    : null;
  const validCategoryId = p.categoryId
    ? workerCatalogUuidSchema.safeParse(p.categoryId)
    : null;
  // Intentional True-404 wire contract: non-UUID route segments return product:null (200)
  // so loadDeclaredRouteCatalog renders HTTP 404 instead of treating upstream as 502.
  if (
    (validProductId && !validProductId.success) ||
    (validCategoryId && !validCategoryId.success)
  ) {
    return respondCatalogJson(
      request,
      {
        merchantId: trusted.merchantId,
        generation: 0,
        availabilityGeneration: 0,
        product: null,
      },
      200
    );
  }
  const signal = trusted.signal ?? request.signal;
  if (signal?.aborted) {
    return respondCatalogJson(
      request,
      { error: 'Product lookup aborted' },
      503
    );
  }
  const rpcResult = await attachAbortSignal(
    trusted.anonClient.rpc('get_edge_storefront_product', {
      p_merchant_id: trusted.merchantId,
      p_product_slug: p.productSlug,
      p_product_id: validProductId?.data ?? null,
      p_sku: p.sku,
      p_category_slug: p.category,
      p_category_id: validCategoryId?.data ?? null,
    }),
    signal
  );
  if (rpcResult.error || !rpcResult.data) {
    return respondCatalogJson(
      request,
      { error: 'Product lookup unavailable' },
      502
    );
  }
  try {
    return respondCatalogJson(
      request,
      boundWorkerCatalogProductPayload(rpcResult.data, p.sku, p.variantId),
      200
    );
  } catch {
    return respondCatalogJson(
      request,
      { error: 'Product payload exceeded safety budget' },
      502
    );
  }
}
