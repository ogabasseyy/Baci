import { buildBaseItemXml } from './build-base-feed-item';
/**
 * Google Merchant Center feed XML builder.
 *
 * Pure XML builder using product data and a prevalidated image manifest.
 * All image URLs come exclusively from the `product_feed_images` manifest.
 */

import {
  normalizeCanonicalProductCondition,
  toGoogleListingCondition,
} from '@baci/shared/lib';
import { collectOfferClaimedImageUrls } from '@/lib/collect-offer-claimed-image-urls';
import { getEligibleConditionOffers } from '@/lib/eligible-condition-offers';
import type { FeedImageManifestEntry } from '@/lib/gmc-feed-images';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { resolveOfferFeedImages } from '@/lib/resolve-offer-feed-images';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';
import { productManufacturerIdentifiers } from '@/lib/variant-product-identifiers';
import { escapeXml } from '@/lib/xml-utils';
import { buildFeedDescription } from './build-feed-description';
import { buildGoogleVariantFeedItems } from './build-google-variant-feed-items';
import {
  buildGoogleColorXml,
  buildGoogleProductDetailXml,
} from './build-product-detail-xml';
import { getFeedStockCount } from './feed-stock';
import type {
  FeedMerchant,
  FeedProduct,
  GoogleMerchantListing,
  ImageManifestMap,
} from './feed-types';
import { resolveFeedImages } from './resolve-feed-images';

export type {
  FeedMerchant,
  FeedOffer,
  FeedProduct,
  FeedVariant,
  GoogleMerchantListing,
  ImageManifestMap,
} from './feed-types';

const VALID_GMC_CONDITIONS = new Set(['new', 'used', 'refurbished'] as const);

const { normalizeParentProductIdentifiers } = productManufacturerIdentifiers;

function isValidForGmc(product: FeedProduct): boolean {
  if (
    product.variant_model !== 'sku_matrix' &&
    (!Number.isFinite(product.price) || product.price <= 0) &&
    getEligibleConditionOffers(product.offers, product.condition).length === 0
  )
    return false;
  if (!product.name || product.name.trim() === '') return false;
  return true;
}

function isValidGmcUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getProductLevelManifestEntries(entries: FeedImageManifestEntry[]) {
  return entries.filter((entry) => !entry.variant_id);
}

function getProductType(product: FeedProduct): string | undefined {
  const normalizedCategory = product.categories?.name?.trim();
  if (normalizedCategory) {
    return normalizedCategory;
  }

  const legacyCategory = product.category?.trim();
  if (legacyCategory) {
    return legacyCategory;
  }

  const categorySlug = product.category_slug?.trim();
  return categorySlug || undefined;
}

function toGmcCondition(condition?: string | null) {
  const gmcCondition = toGoogleListingCondition(condition);
  return gmcCondition && VALID_GMC_CONDITIONS.has(gmcCondition)
    ? gmcCondition
    : 'new';
}

function getConditionedVariants(product: FeedProduct) {
  return (product.variants || []).filter((variant) =>
    Boolean(toGoogleListingCondition(variant.condition))
  );
}

/** Render XML or collect eligible rows using the same prevalidated images. */
export function generateGoogleMerchantFeed(
  products: FeedProduct[],
  merchant: FeedMerchant,
  baseUrl: string,
  imageManifest: ImageManifestMap,
  collectListing?: (listing: GoogleMerchantListing) => void,
  renderXml = true,
  onMissingImage?: (variantId: string) => void
): string {
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  const brandName = merchant.business_name;
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');

  const items = products
    .filter(isValidForGmc)
    .map((product) => {
      const productUrl = buildAgentProductUrl({
        baseUrl: normalizedBaseUrl,
        product,
      });
      if (!isValidGmcUrl(productUrl)) return null;

      const manifestEntries = imageManifest[product.id] || [];
      const eligibleOffers = getEligibleConditionOffers(
        product.offers,
        product.condition
      );
      const offerClaimedImages = collectOfferClaimedImageUrls(eligibleOffers);
      const productLevelImages = resolveFeedImages(
        getProductLevelManifestEntries(manifestEntries),
        offerClaimedImages,
        renderXml
      );
      const description = renderXml ? buildFeedDescription(product) : '';
      const colorXml = renderXml ? buildGoogleColorXml(product) : '';
      const productDetailsXml = renderXml
        ? buildGoogleProductDetailXml(product)
        : '';
      const shippingWeight =
        renderXml && product.weight_value && product.weight_unit
          ? `        <g:shipping_weight>${product.weight_value} ${product.weight_unit}</g:shipping_weight>`
          : '';
      const effectiveBrand = product.brand || brandName;
      const productType = getProductType(product);
      if (product.variant_model === 'sku_matrix') {
        return buildGoogleVariantFeedItems({
          product,
          variants: getConditionedVariants(product),
          manifest: manifestEntries,
          productUrl,
          currency,
          brand: effectiveBrand,
          familyRow: merchant.gmc_variants_enabled === false,
          collectListing,
          onMissingImage,
          renderXml,
        });
      }
      // Simple-product rows carry parent identifiers only when they are
      // usable non-blank strings; whitespace must not reach the feed.
      const productIdentifiers = normalizeParentProductIdentifiers(product);
      const parentCondition =
        product.condition == null
          ? 'new'
          : toGoogleListingCondition(product.condition);
      // Variant rows must carry an id that differs from their
      // item_group_id: qualify the base-condition row once offers group it.
      const hasConditionOffers = eligibleOffers.length > 0;
      const baseItemId =
        hasConditionOffers && parentCondition
          ? `${product.id}-${parentCondition}`
          : product.id;
      let baseItem = '';
      if (
        productLevelImages &&
        parentCondition &&
        Number.isFinite(product.price) &&
        product.price > 0
      ) {
        const stock = getFeedStockCount(product);
        collectListing?.({
          id: baseItemId,
          product,
          imageUrl: productLevelImages.primaryImageUrl,
          url: productUrl,
          title: product.name,
          price: product.price,
          stock,
        });
        if (renderXml)
          baseItem = buildBaseItemXml({
            additionalImagesXml: productLevelImages.additionalImagesXml,
            availability: stock > 0 ? 'in_stock' : 'out_of_stock',
            brandName: effectiveBrand,
            compareAtPrice: product.compare_at_price,
            condition: toGmcCondition(product.condition),
            colorXml,
            currency,
            description,
            googleProductCategory: product.google_product_category,
            gtin: productIdentifiers.gtin,
            id: baseItemId,
            groupId: hasConditionOffers ? product.id : undefined,
            imageUrl: productLevelImages.primaryImageUrl,
            mpn: productIdentifiers.mpn,
            price: product.price,
            productDetailsXml,
            productType,
            shippingWeight,
            stockCount: stock,
            title: product.name,
            url: productUrl,
          });
      }

      if (eligibleOffers.length === 0) {
        return baseItem;
      }

      const offerItems = eligibleOffers.map((offer) => {
        const offerImages = resolveOfferFeedImages(
          offer.images,
          manifestEntries,
          offerClaimedImages,
          renderXml
        );
        if (!offerImages) return '';
        const offerStock = getFeedStockCount(product, offer);
        const offerAvailability = offerStock > 0 ? 'in_stock' : 'out_of_stock';

        const url = `${productUrl}?condition=${normalizeCanonicalProductCondition(offer.condition) || offer.condition}`;
        collectListing?.({
          id: offer.id,
          product,
          offer,
          imageUrl: offerImages.imageUrl,
          url,
          title: product.name,
          price: offer.price,
          stock: offerStock,
        });
        if (!renderXml) return '';
        const offerLines = [
          `        <g:id>${escapeXml(offer.id)}</g:id>`,
          `        <g:item_group_id>${escapeXml(product.id)}</g:item_group_id>`,
          `        <g:title>${escapeXml(product.name)}</g:title>`,
          `        <g:description>${escapeXml(description)}</g:description>`,
          `        <g:link>${escapeXml(url)}</g:link>`,
          `        <g:canonical_link>${escapeXml(productUrl)}</g:canonical_link>`,
          `        <g:image_link>${escapeXml(offerImages.imageUrl)}</g:image_link>`,
          offerImages.additionalImagesXml,
          `        <g:availability>${offerAvailability}</g:availability>`,
          `        <g:quantity>${offerStock}</g:quantity>`,
          typeof offer.compare_at_price === 'number' &&
          offer.compare_at_price > offer.price
            ? `        <g:price>${offer.compare_at_price.toFixed(2)} ${currency}</g:price>\n        <g:sale_price>${offer.price.toFixed(2)} ${currency}</g:sale_price>`
            : `        <g:price>${offer.price.toFixed(2)} ${currency}</g:price>`,
          `        <g:brand>${escapeXml(effectiveBrand)}</g:brand>`,
          `        <g:condition>${toGmcCondition(offer.condition)}</g:condition>`,
          productIdentifiers.gtin
            ? `        <g:gtin>${escapeXml(productIdentifiers.gtin)}</g:gtin>`
            : '',
          productIdentifiers.mpn
            ? `        <g:mpn>${escapeXml(productIdentifiers.mpn)}</g:mpn>`
            : '',
          productIdentifiers.gtin || (productIdentifiers.mpn && effectiveBrand)
            ? '        <g:identifier_exists>yes</g:identifier_exists>'
            : '        <g:identifier_exists>no</g:identifier_exists>',
          colorXml,
          productDetailsXml,
          product.google_product_category
            ? `        <g:google_product_category>${escapeXml(product.google_product_category)}</g:google_product_category>`
            : '',
          productType
            ? `        <g:product_type>${escapeXml(productType)}</g:product_type>`
            : '',
          shippingWeight,
        ].filter(Boolean);

        return `    <item>\n${offerLines.join('\n')}\n    </item>`;
      });

      return [baseItem, ...offerItems].join('\n');
    })
    .filter(Boolean)
    .join('\n');

  if (!renderXml) return '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${escapeXml(brandName)} - Product Feed</title>
    <link>${escapeXml(normalizedBaseUrl)}</link>
    <description>Product feed for ${escapeXml(brandName)}</description>
${items}
  </channel>
</rss>`;
}
