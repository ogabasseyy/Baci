import { NextResponse } from 'next/server';
import { AGENT_READINESS_CACHE_CONTROL } from '@/config/agent-readiness';
import { buildOAuthProtectedResourceMetadata } from '@/lib/agentic/oauth-protected-resource-metadata';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

export async function GET(request: Request): Promise<NextResponse> {
  const { merchant, hostname } = await resolveStorefrontAgentMerchant(request);
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });

  return NextResponse.json(
    buildOAuthProtectedResourceMetadata({
      baseUrl: buildRequestBaseUrl(request),
      storeName,
    }),
    {
      headers: {
        'Cache-Control': AGENT_READINESS_CACHE_CONTROL,
        'Vercel-CDN-Cache-Control': 'no-store',
      },
    }
  );
}
