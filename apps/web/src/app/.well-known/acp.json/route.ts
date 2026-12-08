import { NextResponse } from 'next/server';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { getRootDomain } from '@/env';
import { buildAcpDiscoveryProfile } from '@/lib/agentic/acp-discovery-profile';
import { buildAgentCommerceManifest } from '@/lib/agentic/agent-commerce-manifest';
import {
  buildAgenticDiscoveryHeaders,
  withDiscoveryRateLimitHeaders,
} from '@/lib/agentic/agentic-response-headers';
import {
  getAgentRequestHostname,
  isPlatformAgentHost,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  buildAgentDiscoveryUnavailableResponse,
} from '@/lib/agentic/storefront-agent-discovery-response';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import { resolveStorefrontMerchantFromRequest } from '@/lib/storefront-merchant';

const ROOT_DOMAIN = (getRootDomain() || 'usebaci.com').toLowerCase();

export async function GET(request: Request) {
  return withDiscoveryRateLimitHeaders(
    await handleAcpGet(request),
    '/.well-known/acp.json'
  );
}

async function handleAcpGet(request: Request) {
  if (isPlatformAgentHost(getAgentRequestHostname(request), ROOT_DOMAIN)) {
    return NextResponse.json(
      { error: 'ACP discovery is only available on storefront hosts' },
      {
        status: 404,
        headers: {
          ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
          'X-Robots-Tag': 'noindex, noarchive',
        },
      }
    );
  }

  const merchantResolution = await resolveStorefrontMerchantFromRequest({
    request,
    rootDomain: ROOT_DOMAIN,
    notFoundError: 'ACP discovery is only available on storefront hosts',
    lookupError: 'Failed to build ACP discovery',
  });

  if (!merchantResolution.success) {
    if (merchantResolution.status === 500) {
      console.error('ACP_DISCOVERY_ERROR:', merchantResolution.cause);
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
  const profile = buildAcpDiscoveryProfile(manifest);

  if (!hasAcpServices(profile)) {
    return NextResponse.json(
      { error: 'ACP discovery is not enabled for this storefront' },
      {
        status: 404,
        headers: {
          ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
          'X-Robots-Tag': 'noindex, noarchive',
        },
      }
    );
  }

  return NextResponse.json(profile, {
    headers: buildAgenticDiscoveryHeaders('/.well-known/acp.json'),
  });
}

function hasAcpServices(
  profile: ReturnType<typeof buildAcpDiscoveryProfile>
): boolean {
  return profile.capabilities.services.length > 0;
}
