import type { Metadata } from 'next';
import { OGABASSEY_URL } from '@/config/ogabassey';
import { getBrandMatchedTwitterHandle } from '@/lib/brand-matched-twitter-handle';
import type { CachedMerchant } from '@/lib/cached-data';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { getDurableProductSeoText } from '@/lib/get-durable-product-seo-text';
import { getProductSeoMoneyCandidates } from '@/lib/get-product-seo-money-candidates';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
  getValidatedProductUrl,
} from '@/lib/seo-utils';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { buildProductPriceSeoCopy } from '@/lib/storefront-product-price-seo';
import {
  getSeoProductName,
  normalizeSeoProductText,
} from '@/lib/storefront-product-slug-disambiguation';
import { getStorefrontProductSocialMetadata } from '@/lib/storefront-product-social-metadata';
import { buildProductSeoDecision } from '@/lib/storefront-seo/build-product-seo-decision';
import { toProductIndexingFacts } from '@/lib/storefront-seo/to-product-indexing-facts';
import {
  DEFAULT_STORE_NAME,
  DEFAULT_STOREFRONT_SEO_CATEGORY,
} from '@/lib/storefront-seo-defaults';
import { mergeStorefrontSmartAppBannerOther } from '@/lib/storefront-smart-app-banner-metadata';
import type { LcpRouteProduct } from './category-product-lcp-projection';
import { resolveServerPdpRouteSelectionStatus } from './critical-variant-selection';

const OGABASSEY_SERP_TITLE_MAX_LENGTH = 60;

function hasExplicitSelectionParamValue(
  value: string | string[] | undefined
): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => item.trim().length > 0);
  }
  return typeof value === 'string' && value.trim().length > 0;
}

function hasExplicitVariantOrOfferQueryParam(
  searchParams?: Record<string, string | string[] | undefined>
): boolean {
  if (!searchParams) {
    return false;
  }
  return (
    hasExplicitSelectionParamValue(searchParams.variantId) ||
    hasExplicitSelectionParamValue(searchParams.variant_id) ||
    hasExplicitSelectionParamValue(searchParams.offer_id)
  );
}

function formatOgabasseySerpStartingPrice(
  minPrice: number,
  hasRange: boolean,
  currency: string
): { amount: number; formattedAmount: string; label: string } {
  const normalizedCurrency = currency.trim().toUpperCase();
  const isNgn = normalizedCurrency === 'NGN';
  const amount = isNgn ? Math.round(minPrice) : minPrice;
  const formattedAmount = formatDisplayCurrency(amount, normalizedCurrency, {
    ...(isNgn ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  });
  return {
    amount,
    formattedAmount,
    label: hasRange ? `From ${formattedAmount}` : formattedAmount,
  };
}

function textMentionsCurrencyAmount(
  text: string,
  targetAmount: number,
  currency: string
): boolean {
  const normalizedCurrency = currency.trim().toUpperCase();
  return getProductSeoMoneyCandidates(text).some(
    (candidate) =>
      candidate.amount !== null &&
      candidate.currencies.includes(normalizedCurrency) &&
      Math.round(candidate.amount) === Math.round(targetAmount)
  );
}

function buyingGuidance(category?: string | null) {
  switch (category) {
    case 'gift-cards':
      return 'Check the denomination and match the card to your account region before buying.';
    case 'nintendo-switch':
    case 'nintendo-switch-2':
    case 'playstation-4':
    case 'playstation-5':
      return 'Check the edition and confirm compatibility with your console before ordering.';
    case 'accessories':
    case 'memory-cards':
      return 'Check the model number and confirm compatibility with your device before ordering.';
    case 'laptops':
    case 'desktops':
      return 'Compare the processor, RAM, storage and condition for the exact model you need.';
    case 'smartphones':
    case 'tablets':
      return 'Check the storage, network support and condition of your chosen model before buying.';
    case 'cameras':
      return 'Check the camera model and what comes in the box before comparing kit prices.';
    default:
      return undefined;
  }
}

export function buildCategoryProductMetadata({
  baseUrl,
  merchant,
  product,
  searchParams,
  storeSlug,
}: {
  baseUrl: string;
  merchant: CachedMerchant;
  product: LcpRouteProduct;
  searchParams?: Record<string, string | string[] | undefined>;
  storeSlug: string;
}): Metadata {
  const canonicalUrl = getValidatedProductUrl(product, baseUrl, merchant.slug);
  const productCategoryName =
    product.categories?.name ||
    product.category ||
    DEFAULT_STOREFRONT_SEO_CATEGORY;
  const merchantDisplayName = merchant.business_name || DEFAULT_STORE_NAME;
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  const priceSeoCopy = buildProductPriceSeoCopy({
    product,
    merchantDisplayName,
    categoryName: productCategoryName,
    currency,
    country: merchant.country,
  });
  const productDescription = getDurableProductSeoText({
    text: product.description,
    product,
  });
  const productMetaDescription = getDurableProductSeoText({
    text: product.meta_description,
    product,
  });
  const isOgabasseyStorefront =
    baseUrl === OGABASSEY_URL && merchant.slug === 'ogabassey';
  const guidance = isOgabasseyStorefront
    ? buyingGuidance(product.categories?.slug || product.category_slug)
    : undefined;
  const ogabasseyPriceInfo =
    isOgabasseyStorefront && priceSeoCopy.range && priceSeoCopy.priceText
      ? formatOgabasseySerpStartingPrice(
          priceSeoCopy.range.min,
          priceSeoCopy.range.hasRange,
          currency
        )
      : null;
  const ogabasseyStartingPrice = ogabasseyPriceInfo?.label ?? null;
  const generatedSeoDescription =
    guidance && priceSeoCopy.priceText
      ? `${getSeoProductName(product)} price in Nigeria on ${merchantDisplayName} (${priceSeoCopy.priceText}). ${guidance}`
      : normalizeSeoProductText(priceSeoCopy.description, product);
  const productDescriptionFallback = productDescription
    ? normalizeSeoProductText(productDescription, product)
    : generatedSeoDescription;
  const alreadyMentionsPrice = Boolean(
    productMetaDescription &&
      ogabasseyPriceInfo &&
      (productMetaDescription.includes(ogabasseyPriceInfo.formattedAmount) ||
        textMentionsCurrencyAmount(
          productMetaDescription,
          ogabasseyPriceInfo.amount,
          currency
        ))
  );
  const enrichedOgabasseyMetaDescription =
    productMetaDescription && ogabasseyStartingPrice && !alreadyMentionsPrice
      ? `${ogabasseyStartingPrice} on ${merchantDisplayName}. ${productMetaDescription}`
      : productMetaDescription;
  const seoDescriptionSource =
    enrichedOgabasseyMetaDescription ||
    (priceSeoCopy.priceText
      ? generatedSeoDescription
      : productDescriptionFallback);
  const seoDescription = generateMetaDescription(seoDescriptionSource, 160, {
    minLength: 110,
    fallback: productDescriptionFallback,
  });
  const socialMetadata = getStorefrontProductSocialMetadata(
    baseUrl,
    product,
    currency
  );
  const normalizedProductMetaTitle = getDurableProductSeoText({
    text: product.meta_title,
    product,
  });
  const normalizedGeneratedTitle = normalizeSeoProductText(
    priceSeoCopy.title,
    product
  );
  const baseTitleSource =
    normalizedProductMetaTitle || normalizedGeneratedTitle;
  const baseTitleAlreadyMentionsPrice = Boolean(
    baseTitleSource &&
      ((ogabasseyStartingPrice &&
        baseTitleSource.includes(ogabasseyStartingPrice)) ||
        (ogabasseyPriceInfo &&
          (baseTitleSource.includes(ogabasseyPriceInfo.formattedAmount) ||
            textMentionsCurrencyAmount(
              baseTitleSource,
              ogabasseyPriceInfo.amount,
              currency
            ))))
  );
  const titleWithPrice =
    ogabasseyStartingPrice && baseTitleSource && !baseTitleAlreadyMentionsPrice
      ? `${baseTitleSource} (${ogabasseyStartingPrice})`
      : null;
  const metadataTitleSource =
    titleWithPrice && titleWithPrice.length <= OGABASSEY_SERP_TITLE_MAX_LENGTH
      ? titleWithPrice
      : baseTitleSource;
  const { metadataTitle, title: metadataTitleText } =
    buildStorefrontMetadataTitle({
      dropSuffixWhenTooLong: true,
      separator: resolveStorefrontSeoTitleSeparator(merchant),
      title: metadataTitleSource,
      suffix: merchantDisplayName,
      fallback:
        normalizeSeoProductText(product.name, product) || productCategoryName,
    });
  const socialMedia = merchant.social_media as
    | Record<string, string>
    | undefined;
  const twitterHandle = getBrandMatchedTwitterHandle(
    merchantDisplayName,
    socialMedia?.twitter
  );
  const robots = buildProductSeoDecision(
    toProductIndexingFacts({
      isStorePublished: merchant.is_published,
      status: product.status,
      name: product.name,
      canonicalUrl,
    })
  );
  const selectionStatus = searchParams
    ? resolveServerPdpRouteSelectionStatus({
        product,
        offers: product.offers,
        searchParams,
      })
    : { hasMissingRouteSelection: false };
  const shouldIndex =
    robots.index &&
    !selectionStatus.hasMissingRouteSelection &&
    !hasExplicitVariantOrOfferQueryParam(searchParams);
  const baseRobots = getIndexableRobotsMetadata();
  const baseGoogleBot =
    typeof baseRobots === 'object' &&
    baseRobots?.googleBot &&
    typeof baseRobots.googleBot === 'object'
      ? baseRobots.googleBot
      : {};

  return {
    title: metadataTitle,
    description: seoDescription,
    keywords: product.keywords ?? undefined,
    alternates: { canonical: canonicalUrl },
    robots: {
      ...(typeof baseRobots === 'object' ? baseRobots : {}),
      index: shouldIndex,
      follow: true,
      googleBot: { ...baseGoogleBot, index: shouldIndex, follow: true },
    },
    openGraph: {
      title: metadataTitleText,
      description: seoDescription,
      images: socialMetadata.openGraphImages,
      url: canonicalUrl,
      type: 'website',
      siteName: merchant.business_name,
    },
    twitter: {
      card: 'summary_large_image',
      title: metadataTitleText,
      description: seoDescription,
      images: socialMetadata.twitterImages,
      ...(twitterHandle && { site: twitterHandle, creator: twitterHandle }),
    },
    other: mergeStorefrontSmartAppBannerOther(storeSlug, socialMetadata.other),
  };
}
