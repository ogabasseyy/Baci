import { NextResponse } from 'next/server';
import { isServedByAgenticHandlers } from '@/app/openapi.json/openapi-components';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { getConfiguredAgenticMerchantSlug } from '@/lib/agentic/merchant-context';
import { buildOAuthProtectedResourceMetadata } from '@/lib/agentic/oauth-protected-resource-metadata';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

export async function GET(request: Request): Promise<NextResponse> {
  const resolved = await resolveStorefrontAgentMerchant(request);
  if (shouldBlockStorefrontAgentDiscovery(resolved)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
    });
  }

  const { merchant, hostname, isOgabasseyHost } = resolved;
  // Withhold OAuth Protected Resource metadata on platform or non-agentic
  // hosts not served by the `/api/agentic/*` handlers (matching openapi.json).
  if (
    !isServedByAgenticHandlers({
      configuredSlug: getConfiguredAgenticMerchantSlug(),
      isOgabasseyHost,
      merchantSlug: merchant?.slug,
    })
  ) {
    return NextResponse.json(
      {
        error: 'OAuth protected resource metadata is not enabled for this host',
      },
      {
        status: 404,
        headers: {
          ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
          'X-Robots-Tag': 'noindex, noarchive',
        },
      }
    );
  }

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
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
      },
    }
  );
}
