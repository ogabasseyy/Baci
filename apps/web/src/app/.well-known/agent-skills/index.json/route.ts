import { NextResponse } from 'next/server';
import {
  type AgentSkillOptions,
  BACI_AGENT_SKILL_PATH,
  buildAgentSkillDescription,
} from '@/config/agent-readiness';
import { buildAgentSkillDigest } from '@/config/agent-skill-digest';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

export async function GET(request: Request): Promise<NextResponse> {
  const baseUrl = buildRequestBaseUrl(request);
  const resolved = await resolveStorefrontAgentMerchant(request);
  const { merchant, isOgabasseyHost } = resolved;
  if (shouldBlockStorefrontAgentDiscovery(resolved)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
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
  const skillOptions: AgentSkillOptions = {
    isOgabassey: isOgabasseyHost,
    repairsEnabled,
    storeName,
  };
  const skillMarkdownDigest = buildAgentSkillDigest(baseUrl, skillOptions);

  return NextResponse.json(
    {
      $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
      skills: [
        {
          name: 'baci-storefront',
          type: 'skill-md',
          description: buildAgentSkillDescription(storeName, {
            mcpEnabled: isOgabasseyHost,
          }),
          url: BACI_AGENT_SKILL_PATH,
          digest: `sha256:${skillMarkdownDigest}`,
        },
      ],
    },
    {
      headers: {
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
      },
    }
  );
}
