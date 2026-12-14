import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_MERCHANT_CACHE_TTL_MS = 5 * 60 * 1000;

interface MerchantIdRow {
  id?: string | null;
}

/**
 * Resolves a storefront merchant ID by slug for public MCP tools, caching only
 * the immutable `slug -> id` lookup within `ttlMs` while re-verifying
 * `storefront_search_merchant_is_visible` on every call so unpublishing a store
 * takes effect immediately without a positive visibility staleness window.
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
  let cachedSlugMerchantId: string | null = null;
  let slugCacheTime = 0;

  return async function getMerchantId(): Promise<string | null> {
    const now = Date.now();
    try {
      let merchantId =
        cachedSlugMerchantId && now - slugCacheTime < ttlMs
          ? cachedSlugMerchantId
          : null;

      if (!merchantId) {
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
          cachedSlugMerchantId = null;
          return null;
        }

        const row = data as MerchantIdRow | null;
        if (!row?.id) {
          cachedSlugMerchantId = null;
          return null;
        }

        merchantId = row.id;
        cachedSlugMerchantId = merchantId;
        slugCacheTime = now;
      }

      const { data: isVisible, error: visibilityError } = await supabase.rpc(
        'storefront_search_merchant_is_visible',
        { p_merchant_id: merchantId }
      );
      if (visibilityError) {
        console.error(
          JSON.stringify({
            type: 'error',
            context: 'getMerchantIdVisibility',
            message: visibilityError.message,
          })
        );
        return null;
      }
      if (isVisible !== true) {
        return null;
      }

      return merchantId;
    } catch (err) {
      console.error(
        JSON.stringify({
          type: 'error',
          context: 'getMerchantId',
          message: err instanceof Error ? err.message : 'Unknown error',
        })
      );
      cachedSlugMerchantId = null;
      return null;
    }
  };
}
