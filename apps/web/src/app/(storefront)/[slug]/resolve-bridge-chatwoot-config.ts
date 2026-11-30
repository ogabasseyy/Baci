import type { ChatwootWidgetConfig } from '@/components/storefront/chatwoot-widget';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import { getStorefrontChatwootWidgetConfig } from '@/lib/chatwoot/storefront-widget-config';

/** Resolves tenant-scoped Chatwoot widget configuration for the streamed layout bridge. */
export function resolveBridgeChatwootConfig(
  merchant: StorefrontShellSnapshot['merchant']
): ChatwootWidgetConfig | null {
  const merchantSlug = merchant.slug || '';
  const chatwootConfig = getStorefrontChatwootWidgetConfig(merchant.id);
  return chatwootConfig && merchantSlug
    ? { ...chatwootConfig, storeSlug: merchantSlug }
    : null;
}
