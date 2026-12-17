import {
  STOREFRONT_BLOG_POST_STATUS_RPC,
  STOREFRONT_PDP_PREFLIGHT_RPC,
  storefrontBlogPostStatusRowSchema,
  storefrontPdpPreflightRowSchema,
} from '@/schemas/storefront-preflight-rpc';

export const ACTIVE_MEMO_TTL_MS = 60_000;
export const PDP_PUBLISHED_ACTIVE_TTL_MS = ACTIVE_MEMO_TTL_MS;

export interface StorefrontPreflightMemoWriteDecision {
  shouldMemoize: boolean;
  ttlMs?: number;
}

function evaluateMemoPolicy<T>(
  row: unknown,
  schema: {
    safeParse: (
      input: unknown
    ) => { success: true; data: T } | { success: false };
  },
  isLongLivedActive: (data: T) => boolean
): StorefrontPreflightMemoWriteDecision {
  const parsed = schema.safeParse(row);
  if (!parsed.success) {
    return { shouldMemoize: false };
  }
  return isLongLivedActive(parsed.data)
    ? { shouldMemoize: true, ttlMs: ACTIVE_MEMO_TTL_MS }
    : { shouldMemoize: true };
}

/**
 * Selects whether an RPC row is safe to memoize and for how long.
 * Published active PDP rows and published live blog-post rows stay memoized
 * for 60s to bound repeat traffic; non-active/negative/redirect/unpublished
 * rows retain the short 3s default memo TTL, and schema-invalid rows are
 * never memoized.
 */
export function getStorefrontPreflightMemoWriteDecision(
  fn: string,
  row: unknown
): StorefrontPreflightMemoWriteDecision {
  if (fn === STOREFRONT_PDP_PREFLIGHT_RPC) {
    return evaluateMemoPolicy(
      row,
      storefrontPdpPreflightRowSchema,
      (data) =>
        data.present &&
        data.storefront_status === 'published' &&
        data.match_kind === 'active'
    );
  }

  if (fn === STOREFRONT_BLOG_POST_STATUS_RPC) {
    return evaluateMemoPolicy(
      row,
      storefrontBlogPostStatusRowSchema,
      (data) =>
        data.storefront_status === 'published' &&
        data.blog_enabled &&
        data.live_present
    );
  }

  return { shouldMemoize: true };
}
