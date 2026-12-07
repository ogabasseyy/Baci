import { NextResponse } from 'next/server';
import {
  AGENT_READINESS_CACHE_CONTROL,
  type AgentSkillOptions,
  BACI_AGENT_SKILL_PATH,
  buildAgentSkillDescription,
} from '@/config/agent-readiness';
import { buildAgentSkillDigest } from '@/config/agent-skill-digest';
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
    return buildAgentDiscoveryDisabledResponse();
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
    : true;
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
        'Cache-Control': AGENT_READINESS_CACHE_CONTROL,
        'Vercel-CDN-Cache-Control': 'no-store',
      },
    }
  );
}
