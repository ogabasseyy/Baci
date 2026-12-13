import { NextResponse } from 'next/server';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { getRootDomain } from '@/env';
import { buildAgentCommerceManifest } from '@/lib/agentic/agent-commerce-manifest';
import {
  buildAgenticDiscoveryHeaders,
  withDiscoveryRateLimitHeaders,
} from '@/lib/agentic/agentic-response-headers';
import { buildBaciPlatformUcpProfile } from '@/lib/agentic/baci-platform-ucp-profile';
import {
  getAgentRequestHostname,
  isPlatformAgentHost,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  buildAgentDiscoveryUnavailableResponse,
} from '@/lib/agentic/storefront-agent-discovery-response';
import { buildUcpDiscoveryProfile } from '@/lib/agentic/ucp-discovery-profile';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import { resolveStorefrontMerchantFromRequest } from '@/lib/storefront-merchant';

const ROOT_DOMAIN = (getRootDomain() || 'usebaci.com').toLowerCase();

export async function GET(request: Request) {
  return withDiscoveryRateLimitHeaders(
    await handleUcpGet(request),
    '/.well-known/ucp'
  );
}

async function handleUcpGet(request: Request) {
  const hostname = getAgentRequestHostname(request);
  if (isPlatformAgentHost(hostname, ROOT_DOMAIN)) {
    return NextResponse.json(
      buildBaciPlatformUcpProfile(buildRequestBaseUrl(request)),
      {
        headers: buildAgenticDiscoveryHeaders('/.well-known/ucp'),
      }
    );
  }

  const merchantResolution = await resolveStorefrontMerchantFromRequest({
    request,
    rootDomain: ROOT_DOMAIN,
    notFoundError: 'UCP profile is only available on storefront hosts',
    lookupError: 'Failed to build UCP profile',
  });

  if (!merchantResolution.success) {
    if (merchantResolution.status === 500) {
      console.error('UCP_PROFILE_ERROR:', merchantResolution.cause);
      return buildAgentDiscoveryUnavailableResponse({
        contentType: 'application/json',
      });
    }

    return NextResponse.json(
      { error: merchantResolution.error },
      {
        status: merchantResolution.status,
        headers: {
          ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
          ...(merchantResolution.status === 404
            ? { 'X-Robots-Tag': 'noindex, noarchive' }
            : {}),
        },
      }
    );
  }

  if (!isStorefrontAgentDiscoveryAllowed(merchantResolution.merchant)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
    });
  }

  const manifest = buildAgentCommerceManifest(
    merchantResolution.merchant,
    buildRequestBaseUrl(request)
  );

  return NextResponse.json(buildUcpDiscoveryProfile(manifest), {
    headers: buildAgenticDiscoveryHeaders('/.well-known/ucp'),
  });
}
