import { buildAgentSkillMarkdown } from '@/config/agent-readiness';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

export async function GET(request: Request): Promise<Response> {
  const baseUrl = buildRequestBaseUrl(request);
  const resolved = await resolveStorefrontAgentMerchant(request);
  const { merchant, isOgabasseyHost } = resolved;
  if (shouldBlockStorefrontAgentDiscovery(resolved)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'text/markdown',
    });
  }
  const storeName =
    merchant?.business_name?.trim() ||
    (isOgabasseyHost ? 'Ogabassey' : undefined);
  const repairsEnabled = merchant
    ? merchant.template_id === OGABASSEY_TEMPLATE_ID ||
      isRepairsCatalogEnabled({
        businessType: merchant.business_type,
        repairsCatalogEnabled:
          merchant.feature_settings?.repairs_catalog_enabled,
      })
    : isOgabasseyHost;

  return new Response(
    buildAgentSkillMarkdown(baseUrl, {
      isOgabassey: isOgabasseyHost,
      repairsEnabled,
      storeName,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
        Vary: 'Accept',
        'X-Robots-Tag': 'noarchive',
      },
    }
  );
}
