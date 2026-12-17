import { type NextRequest, NextResponse } from 'next/server';
import { generateCurrentOpenAIProductFeed } from '@/app/api/feed/openai/current-feed-generator';
import { getCachedOpenAIFeedData } from '@/app/api/feed/openai/feed-data';
import type { Merchant } from '@/app/api/feed/openai/feed-types';
import { generateOpenAIFeed } from '@/app/api/feed/openai/legacy-feed-generator';
import { generateStableFeed } from '@/app/api/feed/openai/stable-feed-generator';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { OGABASSEY_MERCHANT_ID, OGABASSEY_URL } from '@/config/ogabassey';
import { getRootDomain } from '@/env';
import {
  buildAgentDiscoveryDisabledResponse,
  buildAgentDiscoveryUnavailableResponse,
} from '@/lib/agentic/storefront-agent-discovery-response';
import { buildRouteRateLimitHeaders } from '@/lib/rate-limit-headers';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import { resolveStorefrontMerchantFromRequest } from '@/lib/storefront-merchant';

const ROOT_DOMAIN = (getRootDomain() || 'usebaci.com').toLowerCase();
const OPENAI_PRODUCT_FEED_NOT_FOUND_ERROR =
  'OpenAI product feed is only available on storefront hosts';
const OPENAI_PRODUCT_FEED_LOOKUP_ERROR =
  'Failed to resolve storefront for OpenAI product feed';

type PublicOpenAIFeedFormat = 'legacy' | 'current' | 'stable';
type OpenAIFeedMerchant = Pick<
  Merchant,
  | 'business_name'
  | 'country'
  | 'custom_domain'
  | 'id'
  | 'logo_url'
  | 'payout_currency'
  | 'slug'
>;

function toOpenAIFeedMerchant(
  merchant: OpenAIFeedMerchant
): OpenAIFeedMerchant {
  return {
    id: merchant.id,
    business_name: merchant.business_name,
    country: merchant.country,
    custom_domain: merchant.custom_domain,
    logo_url: merchant.logo_url,
    payout_currency: merchant.payout_currency,
    slug: merchant.slug,
  };
}

export async function createPublicOpenAIFeedResponse(
  request: NextRequest,
  format: PublicOpenAIFeedFormat
): Promise<NextResponse> {
  const resolution = await resolveStorefrontMerchantFromRequest({
    request,
    rootDomain: ROOT_DOMAIN,
    notFoundError: OPENAI_PRODUCT_FEED_NOT_FOUND_ERROR,
    lookupError: OPENAI_PRODUCT_FEED_LOOKUP_ERROR,
  });

  if (!resolution.success) {
    if (resolution.status === 500) {
      console.error('OPENAI_PUBLIC_FEED_RESOLUTION_ERROR:', resolution.cause);
      return buildAgentDiscoveryUnavailableResponse({
        contentType: 'application/json',
      });
    }

    return NextResponse.json(
      { error: resolution.error },
      {
        status: resolution.status,
        headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
      }
    );
  }

  if (!isStorefrontAgentDiscoveryAllowed(resolution.merchant)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
    });
  }

  if (format === 'stable' && resolution.merchant.id !== OGABASSEY_MERCHANT_ID) {
    return NextResponse.json(
      { error: 'Feed not available' },
      { status: 404, headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
    );
  }
  try {
    const merchant = toOpenAIFeedMerchant(resolution.merchant);
    const { imageManifest, products } = await getCachedOpenAIFeedData(
      merchant.id
    );
    const baseUrl = buildRequestBaseUrl(request);
    const resolvedImageManifest = imageManifest ?? {};
    const generators = {
      current: generateCurrentOpenAIProductFeed,
      legacy: generateOpenAIFeed,
      stable: generateStableFeed,
    };
    const feedLines = generators[format](
      products,
      merchant,
      format === 'stable' ? OGABASSEY_URL : baseUrl,
      resolvedImageManifest
    );
    if (format === 'stable' && !feedLines.length)
      return buildAgentDiscoveryUnavailableResponse({
        contentType: 'application/json',
      });

    return new NextResponse(feedLines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
        ...buildRouteRateLimitHeaders('/api/storefront'),
      },
    });
  } catch (error) {
    console.error('OPENAI_PUBLIC_FEED_GENERATION_ERROR:', error);

    return NextResponse.json(
      { error: 'Failed to generate OpenAI product feed' },
      { status: 500, headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
    );
  }
}
