import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_MERCHANT_CACHE_TTL_MS = 5 * 60 * 1000;

interface MerchantPublicationRow {
  id?: string | null;
  is_published?: boolean | null;
  is_platform_admin?: boolean | null;
}

/**
 * Resolves and caches a storefront merchant ID by slug for public MCP tools,
 * failing closed (`null`) unless the merchant row is explicitly published or a
 * platform admin (`is_published === true || is_platform_admin === true`).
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
        .select('id, is_published, is_platform_admin')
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

      const row = data as MerchantPublicationRow | null;
      const isPublishedOrAdmin =
        row?.is_published === true || row?.is_platform_admin === true;
      if (!row?.id || !isPublishedOrAdmin) {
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
