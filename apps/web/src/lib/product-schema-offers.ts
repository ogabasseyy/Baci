import { toSchemaItemConditionUri } from '@baci/shared/lib/product-condition';
import type { MerchantReturnPolicy } from 'schema-dts';
import { getProductSchemaAvailability } from './product-schema-availability';
import { getConditionOfferSchemaAvailability } from './product-schema-condition-offer-availability';
import { isValidMerchantIdentifier } from './product-schema-identifier';
import { productSchemaOfferShippingEligibility } from './product-schema-offer-shipping-eligibility';
import { buildSharedOfferPolicies } from './product-schema-shared-offer-policies';
import { buildSharedVariantOfferSeller } from './product-schema-shared-variant-seller';
import type { ProductSchemaShippingDetails } from './product-schema-shipping';
import type { OfferSchema, Product } from './products';
import { normalizeSeoCurrencyPrice } from './storefront-currency-price';

export function getSchemaItemCondition(
  condition?: string | null
): string | undefined {
  if (!condition || condition.trim() === '') {
    return 'https://schema.org/NewCondition';
  }

  return toSchemaItemConditionUri(condition);
}

export interface BuildBaseProductSchemaOffersInput {
  product: Product;
  currency: string;
  structuredDataProductUrl?: URL;
  seller: { '@type': 'Organization'; '@id'?: string; name: string };
  acceptedPaymentMethod?: string[];
  shippingDetails?: ProductSchemaShippingDetails;
  hasMerchantReturnPolicy?: MerchantReturnPolicy;
}

export interface BaseProductSchemaOffersResult {
  offers: OfferSchema | OfferSchema[] | undefined;
  hasMultipleConditionOffers: boolean;
}

/**
 * Builds the non-variant `Product.offers` field (either a single base-product
 * `Offer` with optional `priceSpecification`, or a `product.offers` array of
 * condition-specific `Offer` entries deduplicating shared seller, shipping, and
 * return-policy nodes via `@id` when multiple condition offers exist).
 */
export function buildBaseProductSchemaOffers({
  product,
  currency,
  structuredDataProductUrl,
  seller,
  acceptedPaymentMethod,
  shippingDetails,
  hasMerchantReturnPolicy,
}: BuildBaseProductSchemaOffersInput): BaseProductSchemaOffersResult {
  const hasVariants = Boolean(product.variants && product.variants.length > 0);
  if (hasVariants) {
    return {
      offers: undefined,
      hasMultipleConditionOffers: false,
    };
  }

  const conditionOffers = product.offers;
  const hasMultipleConditionOffers = Boolean(
    conditionOffers && conditionOffers.length > 1
  );
  const productUrl = structuredDataProductUrl?.toString();

  if (conditionOffers && conditionOffers.length > 0) {
    const fallbackGroupId = isValidMerchantIdentifier(product.slug)
      ? String(product.slug)
      : isValidMerchantIdentifier(product.id)
        ? String(product.id)
        : 'product';
    const shippingEligibility = conditionOffers.map((offer) =>
      productSchemaOfferShippingEligibility.isConditionOfferEligible(
        product,
        offer
      )
    );
    const firstPurchasableIndex = shippingEligibility.indexOf(true);
    const sharedPolicies = hasMultipleConditionOffers
      ? buildSharedOfferPolicies(
          structuredDataProductUrl,
          fallbackGroupId,
          shippingDetails,
          hasMerchantReturnPolicy,
          firstPurchasableIndex
        )
      : undefined;
    const sharedSeller = hasMultipleConditionOffers
      ? buildSharedVariantOfferSeller(
          structuredDataProductUrl,
          fallbackGroupId,
          conditionOffers.length,
          seller,
          acceptedPaymentMethod
        )
      : undefined;

    const offers: OfferSchema[] = conditionOffers.map((offer, offerIndex) => {
      const isEligibleForShipping = Boolean(shippingEligibility[offerIndex]);
      if (sharedPolicies && sharedSeller) {
        return {
          '@type': 'Offer',
          price: normalizeSeoCurrencyPrice(offer.price, currency),
          priceCurrency: currency,
          ...(productUrl && { url: productUrl }),
          availability: getConditionOfferSchemaAvailability(product, offer),
          itemCondition: getSchemaItemCondition(offer.condition),
          seller: sharedSeller(offerIndex),
          ...sharedPolicies(offerIndex, {
            includeShipping: isEligibleForShipping,
          }),
        };
      }

      return {
        '@type': 'Offer',
        price: normalizeSeoCurrencyPrice(offer.price, currency),
        priceCurrency: currency,
        ...(productUrl && { url: productUrl }),
        availability: getConditionOfferSchemaAvailability(product, offer),
        itemCondition: getSchemaItemCondition(offer.condition),
        seller,
        ...(acceptedPaymentMethod && { acceptedPaymentMethod }),
        ...(shippingDetails && isEligibleForShipping && { shippingDetails }),
        ...(hasMerchantReturnPolicy && { hasMerchantReturnPolicy }),
      };
    });

    return {
      offers,
      hasMultipleConditionOffers,
    };
  }

  const normalizedPrice = normalizeSeoCurrencyPrice(product.price, currency);
  const offer: OfferSchema = {
    '@type': 'Offer',
    price: normalizedPrice,
    priceCurrency: currency,
    ...(productUrl && { url: productUrl }),
    availability: getProductSchemaAvailability(product),
    itemCondition: getSchemaItemCondition(product.condition),
    seller,
    ...(acceptedPaymentMethod && { acceptedPaymentMethod }),
    ...(shippingDetails &&
      productSchemaOfferShippingEligibility.isBaseProductOfferEligible(
        product
      ) && { shippingDetails }),
    ...(hasMerchantReturnPolicy && { hasMerchantReturnPolicy }),
    ...(product.compare_at_price &&
      product.compare_at_price > product.price && {
        priceSpecification: {
          '@type': 'PriceSpecification',
          price: normalizedPrice,
          priceCurrency: currency,
          valueAddedTaxIncluded: product.taxable !== false,
        },
      }),
  };

  return {
    offers: offer,
    hasMultipleConditionOffers: false,
  };
}
