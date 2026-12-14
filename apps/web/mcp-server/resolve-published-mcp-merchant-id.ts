import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_MERCHANT_CACHE_TTL_MS = 5 * 60 * 1000;

interface MerchantIdRow {
  id?: string | null;
}

/**
 * Resolves and caches a storefront merchant ID by slug for public MCP tools,
 * failing closed (`null`) unless `storefront_search_merchant_is_visible`
 * confirms the merchant is published or an exempt platform-admin store
 * (`merchants.is_platform_admin` is revoked from `anon`, so direct column
 * selection would fail with `42501`).
 */
export function createPublishedMcpMerchantResolver({
  supabase,
  slug,
  ttlMs = DEFAULT_MERCHANT_CACHE_TTL_MS,
}: {
  supabase: SupabaseClient;
  slug: string;
  ttlMs?: number;
}): () => Promise<string | null> {
  let cachedMerchantId: string | null = null;
  let merchantIdCacheTime = 0;

  return async function getMerchantId(): Promise<string | null> {
    const now = Date.now();
    if (cachedMerchantId && now - merchantIdCacheTime < ttlMs) {
      return cachedMerchantId;
    }

    try {
      const { data, error } = await supabase
        .from('merchants')
        .select('id')
        .eq('slug', slug)
        .single();

      if (error) {
        console.error(
          JSON.stringify({
            type: 'error',
            context: 'getMerchantId',
            message: error.message,
          })
        );
        cachedMerchantId = null;
        return null;
      }

      const row = data as MerchantIdRow | null;
      if (!row?.id) {
        cachedMerchantId = null;
        return null;
      }

      const { data: isVisible, error: visibilityError } = await supabase.rpc(
        'storefront_search_merchant_is_visible',
        { p_merchant_id: row.id }
      );
      if (visibilityError) {
        console.error(
          JSON.stringify({
            type: 'error',
            context: 'getMerchantIdVisibility',
            message: visibilityError.message,
          })
        );
        cachedMerchantId = null;
        return null;
      }
      if (isVisible !== true) {
        cachedMerchantId = null;
        return null;
      }

      cachedMerchantId = row.id;
      merchantIdCacheTime = now;
      return cachedMerchantId;
    } catch (err) {
      console.error(
        JSON.stringify({
          type: 'error',
          context: 'getMerchantId',
          message: err instanceof Error ? err.message : 'Unknown error',
        })
      );
      cachedMerchantId = null;
      return null;
    }
  };
}
