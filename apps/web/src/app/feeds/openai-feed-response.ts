import { type NextRequest, NextResponse } from 'next/server';
import { generateBusinessHubFeed } from '@/app/api/feed/openai/business-hub-feed';
import { generateCurrentOpenAIProductFeed } from '@/app/api/feed/openai/current-feed-generator';
import { getCachedOpenAIFeedData } from '@/app/api/feed/openai/feed-data';
import type { Merchant } from '@/app/api/feed/openai/feed-types';
import { generateOpenAIFeed } from '@/app/api/feed/openai/legacy-feed-generator';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import {
  buildAgentDiscoveryDisabledResponse,
  buildAgentDiscoveryUnavailableResponse,
} from '@/lib/agentic/storefront-agent-discovery-response';
import { businessHubMarket } from '@/lib/business-hub-market';
import { DEFAULT_ROOT_DOMAIN } from '@/lib/default-root-domain';
import { buildRouteRateLimitHeaders } from '@/lib/rate-limit-headers';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import { resolveStorefrontMerchantFromRequest } from '@/lib/storefront-merchant';

const ROOT_DOMAIN = (
  process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN
).toLowerCase();
const OPENAI_PRODUCT_FEED_NOT_FOUND_ERROR =
  'OpenAI product feed is only available on storefront hosts';
const OPENAI_PRODUCT_FEED_LOOKUP_ERROR =
  'Failed to resolve storefront for OpenAI product feed';

const generators = {
  legacy: generateOpenAIFeed,
  current: generateCurrentOpenAIProductFeed,
  businessHub: generateBusinessHubFeed,
};
type PublicOpenAIFeedFormat = keyof typeof generators;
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

  try {
    const merchant = toOpenAIFeedMerchant(resolution.merchant);
    const preview =
      format === 'businessHub' &&
      request.nextUrl.searchParams.getAll('preview').includes('1');
    if (format === 'businessHub') {
      // The host selects the shop. The subscription can only narrow that result.
      const ids = request.nextUrl.searchParams.getAll('merchant_id');
      if (ids.length !== 1 || ids[0] !== merchant.id) {
        return NextResponse.json(
          { error: 'Feed subscription not found' },
          { status: 404, headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
        );
      }
      const market = businessHubMarket(merchant);
      if (!market || (!market.enabled && !preview)) {
        return NextResponse.json(
          {
            error:
              'Business Hub uploads are unavailable for this storefront market or currency.',
          },
          { status: 422, headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
        );
      }
    }
    const { imageManifest, products } = await getCachedOpenAIFeedData(
      merchant.id
    );
    const baseUrl = buildRequestBaseUrl(request);
    const resolvedImageManifest = imageManifest ?? {};
    const args = [products, merchant, baseUrl, resolvedImageManifest] as const;
    const feedLines =
      format === 'businessHub'
        ? generators.businessHub(...args, { preview })
        : generators[format](...args);
    if (format === 'businessHub' && !feedLines.length) {
      return NextResponse.json(
        { error: 'No eligible products for Business Hub' },
        { status: 422, headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
      );
    }

    // Large Business Hub snapshots exceed the buffered response limit.
    const body =
      format === 'businessHub'
        ? streamSnapshot(feedLines)
        : feedLines.join('\n');
    return new NextResponse(body, {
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

function streamSnapshot(lines: string[]) {
  let index = 0;
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = lines.slice(index, index + 32);
      index += chunk.length;
      controller.enqueue(encoder.encode(`${chunk.join('\n')}\n`));
      if (index >= lines.length) controller.close();
    },
  });
}
