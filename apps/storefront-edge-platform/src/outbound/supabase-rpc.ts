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

export function emptyUnpublishedCatalog(
  merchantId: string,
  isSearch: boolean,
  gen = 0
) {
  return isSearch
    ? {
        merchantId,
        generation: gen,
        availabilityGeneration: gen,
        products: [],
        facets: { brands: [], conditions: [], totalMatches: 0 },
      }
    : {
        merchantId,
        generation: gen,
        availabilityGeneration: gen,
        product: null,
      };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidTenantUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export interface OutboundTenantParameters {
  merchantId?: string;
  merchantSlug?: string;
  isPreview?: boolean | string | number;
  buildDigest?: string;
  ALLOW_LOCAL_HARNESS_CTX_PROPS?: boolean | string;
}

// Cloudflare Workers for Platforms delivers `dispatch_namespaces[].outbound.parameters`
// (configured in `wrangler.dispatch.jsonc` and passed via `namespace.get(..., { outbound })`)
// on `env.<parameter>`. `ctxProps` is honored ONLY when `ALLOW_LOCAL_HARNESS_CTX_PROPS` is
// explicitly enabled in local workerd test harnesses and never in production.
export function resolveTrustedOutboundTenantBinding(
  env: OutboundTenantParameters,
  ctxProps?: unknown
): {
  trustedMerchantId: string;
  trustedMerchantSlug: string;
  isPreviewMode: boolean;
  trustedBuildDigest: string;
} | null {
  const allowHarnessProps =
    env.ALLOW_LOCAL_HARNESS_CTX_PROPS === true ||
    env.ALLOW_LOCAL_HARNESS_CTX_PROPS === 'true';
  const props =
    allowHarnessProps &&
    ctxProps &&
    typeof ctxProps === 'object' &&
    !Array.isArray(ctxProps)
      ? (ctxProps as Partial<OutboundTenantParameters>)
      : undefined;
  const rawId = env.merchantId ?? props?.merchantId;
  const rawSlug = env.merchantSlug ?? props?.merchantSlug;
  const rawPreview = env.isPreview ?? props?.isPreview;
  const rawDigest = env.buildDigest ?? props?.buildDigest;
  const trustedMerchantId = typeof rawId === 'string' ? rawId.trim() : '';
  const trustedMerchantSlug = typeof rawSlug === 'string' ? rawSlug.trim() : '';
  const isPreviewMode =
    rawPreview === true ||
    rawPreview === 'true' ||
    rawPreview === '1' ||
    rawPreview === 1;
  const trustedBuildDigest =
    typeof rawDigest === 'string' && /^[a-f0-9]{64}$/i.test(rawDigest)
      ? rawDigest.toLowerCase()
      : '';
  if (
    !isValidTenantUuid(trustedMerchantId) ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(trustedMerchantSlug) ||
    (isPreviewMode && !trustedBuildDigest)
  ) {
    return null;
  }
  return {
    trustedMerchantId,
    trustedMerchantSlug,
    isPreviewMode,
    trustedBuildDigest,
  };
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

const RPC_IDENTIFIER_RE = /^[a-z][a-z0-9_]{2,63}$/;
const SUPABASE_PROJECT_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.(?:co|in)$/;

/**
 * Validates that the operator-configured `SUPABASE_URL` is a credential-free,
 * default-port HTTPS origin pinned to a public Supabase project hostname
 * (`<project>.supabase.co` or `<project>.supabase.in`). Rejects arbitrary custom
 * hostnames (preventing DNS-rebinding SSRF to private/metadata IPs), IP literals,
 * non-HTTPS schemes, non-default ports, and path/query/hash components; public DNS
 * resolution for `*.supabase.co` / `*.supabase.in` is trusted at the Cloudflare edge.
 * Untrusted user-Worker egress SSRF blocking (`url.origin !== 'https://catalog.baci.internal'`
 * -> HTTP 403) is enforced upstream in `src/outbound/worker.ts`.
 */
export function validateSupabaseRpcOrigin(rawSupabaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawSupabaseUrl);
  } catch {
    throw new Error('INVALID_SUPABASE_URL');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    !SUPABASE_PROJECT_HOST_RE.test(host)
  ) {
    throw new Error('INVALID_SUPABASE_URL');
  }
  return parsed.origin;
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
  if (!RPC_IDENTIFIER_RE.test(rpcName)) {
    throw new Error('INVALID_SUPABASE_RPC_NAME');
  }
  const trustedOrigin = validateSupabaseRpcOrigin(supabaseUrl);
  const rpcUrl = `${trustedOrigin}/rest/v1/rpc/${rpcName}`;
  const res = await fetch(rpcUrl, {
    method: 'POST',
    // workerd rejects redirect: "error"; use "manual" and fail closed on 3xx so headers never leave the pinned Supabase origin.
    redirect: 'manual',
    headers: {
      'content-type': 'application/json',
      apikey: supabaseAnonKey,
      authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify(args),
    signal,
  });
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new Error('SUPABASE_RPC_REDIRECT_BLOCKED');
  }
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
