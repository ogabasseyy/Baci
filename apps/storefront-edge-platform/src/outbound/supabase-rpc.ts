export const MAX_OUTBOUND_RESPONSE_BYTES = 262_144;
export const MAX_OUTBOUND_RPC_RAW_BYTES = 2 * 1024 * 1024;

export const ALLOWED_SEARCH_PARAMS = [
  'brand',
  'category',
  'categoryId',
  'condition',
  'limit',
  'page',
  'q',
] as const;

export const ALLOWED_PRODUCT_PARAMS = [
  'category',
  'categoryId',
  'productId',
  'productSlug',
  'sku',
  'variantId',
] as const;

export function outboundJsonResponse(
  method: string,
  payload: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(method === 'HEAD' ? null : JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export function emptyCatalogFallback(merchantId: string, isSearch: boolean) {
  return isSearch
    ? {
        merchantId,
        generation: 0,
        availabilityGeneration: 0,
        title: 'Category Not Found',
        categoryExists: false,
        products: [],
        facets: { brands: [], conditions: [], totalMatches: 0 },
      }
    : { merchantId, generation: 0, availabilityGeneration: 0, product: null };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidTenantUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export async function readBoundedResponseJson(
  response: Response,
  maxBytes = MAX_OUTBOUND_RESPONSE_BYTES
): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('Outbound response exceeded byte budget');
        throw new Error('OUTBOUND_RESPONSE_OVERSIZE');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged));
}

export async function callAnonSupabaseRpc(
  supabaseUrl: string | undefined,
  supabaseAnonKey: string | undefined,
  rpcName: string,
  args: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  if (!supabaseAnonKey || !supabaseUrl) {
    throw new Error('MISSING_SUPABASE_ANON_CONFIG');
  }
  const rpcUrl = new URL(`/rest/v1/rpc/${rpcName}`, supabaseUrl);
  const res = await fetch(rpcUrl.toString(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: supabaseAnonKey,
      authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify(args),
    signal,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`RPC_${rpcName}_HTTP_${res.status}`);
  }
  return readBoundedResponseJson(res, MAX_OUTBOUND_RPC_RAW_BYTES);
}

export function normalizeQueryKey(
  params: URLSearchParams,
  allowedKeys: readonly string[]
): URLSearchParams {
  const normalized = new URLSearchParams();
  for (const key of allowedKeys) {
    const val = params.get(key)?.trim();
    if (val) normalized.set(key, val.slice(0, 256));
  }
  return normalized;
}

export function extractEnvelopeProductIds(
  envelope: Record<string, unknown>
): string[] {
  const candidates = Array.isArray(envelope.products)
    ? envelope.products
    : envelope.product
      ? [envelope.product]
      : [];
  const ids: string[] = [];
  for (const item of candidates) {
    const id =
      item && typeof item === 'object' ? (item as { id?: unknown }).id : null;
    if (typeof id === 'string' && isValidTenantUuid(id)) ids.push(id);
  }
  return ids.slice(0, 100);
}
