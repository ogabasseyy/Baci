import { cacheLife, cacheTag } from 'next/cache';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import {
  type FeedMerchantRecord,
  MerchantNotFoundError,
  resolveFeedMerchant,
} from '@/lib/feed-identifier';
import { logger } from '@/lib/logger';
import { generateGoogleMerchantFeed } from './feed-builder';
import { getCachedGoogleMerchantFeedData } from './feed-data';
import { hydrateGoogleMerchantFeedProducts } from './hydrate-google-feed-inventory';
import { buildMerchantBaseUrl } from './route-utils';

const GOOGLE_MERCHANT_FEED_XML_CACHE_VERSION = 'google-merchant-xml-v2';

async function getCachedGoogleMerchantFeedXml(
  resolvedMerchant: FeedMerchantRecord,
  cacheVersion: string
): Promise<string> {
  'use cache';
  void cacheVersion;
  cacheLife('products');
  cacheTag('google-merchant-feed', `merchant-feed-${resolvedMerchant.id}`);

  const { custom_domain, slug, products, imageManifest } =
    await getCachedGoogleMerchantFeedData(
      resolvedMerchant.id,
      resolvedMerchant.slug
    );
  const hydratedProducts = await hydrateGoogleMerchantFeedProducts(
    resolvedMerchant.id,
    products
  );

  const merchant = {
    ...resolvedMerchant,
    custom_domain,
  };
  const baseUrl = buildMerchantBaseUrl({ slug, custom_domain });

  if (
    merchant.id !== OGABASSEY_MERCHANT_ID ||
    merchant.gmc_variants_enabled === false
  ) {
    return generateGoogleMerchantFeed(
      hydratedProducts,
      merchant,
      baseUrl,
      imageManifest
    );
  }

  // Count only variants that passed the builder's eligibility checks.
  const missing = new Set<string>();
  const xml = generateGoogleMerchantFeed(
    hydratedProducts,
    merchant,
    baseUrl,
    imageManifest,
    undefined,
    true,
    (id) => {
      missing.add(id);
    }
  );
  if (missing.size) {
    logger.warn({
      message:
        'Ogabassey Merchant feed omitted variants without a verified image',
      missingCount: missing.size,
      variantIds: Array.from(missing).slice(0, 20),
    });
  }
  return xml;
}

type GoogleMerchantFeedServiceSuccess = {
  success: true;
  merchantId: string;
  xml: string;
};

type GoogleMerchantFeedServiceFailure = {
  success: false;
  error: string;
  status: 404 | 500;
  cause: unknown;
};

export type GoogleMerchantFeedServiceResult =
  | GoogleMerchantFeedServiceSuccess
  | GoogleMerchantFeedServiceFailure;

export async function generateGoogleMerchantFeedForIdentifier({
  identifier,
  isBySlug,
}: {
  identifier: string;
  isBySlug: boolean;
}): Promise<GoogleMerchantFeedServiceResult> {
  try {
    const resolvedMerchant = await resolveFeedMerchant(identifier, isBySlug);
    const xml = await getCachedGoogleMerchantFeedXml(
      resolvedMerchant,
      GOOGLE_MERCHANT_FEED_XML_CACHE_VERSION
    );

    return {
      success: true,
      merchantId: resolvedMerchant.id,
      xml,
    };
  } catch (error) {
    if (error instanceof MerchantNotFoundError) {
      return {
        success: false,
        status: 404,
        error: 'Merchant not found',
        cause: error,
      };
    }

    logger.error({
      message: 'Failed to generate Google Merchant feed',
      error,
      identifier,
      isBySlug,
    });

    return {
      success: false,
      status: 500,
      error: 'Failed to generate feed',
      cause: error,
    };
  }
}
