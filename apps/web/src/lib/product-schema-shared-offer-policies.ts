import type { MerchantReturnPolicy, OfferShippingDetails } from 'schema-dts';
import { getProductScopedPrefix } from './product-schema-scoped-id-prefix';
import type { ProductSchemaShippingDetails } from './product-schema-shipping';

type NodeReference = { '@id': string };

export interface SharedOfferPolicies {
  shippingDetails?:
    | OfferShippingDetails
    | OfferShippingDetails[]
    | NodeReference
    | NodeReference[];
  hasMerchantReturnPolicy?: MerchantReturnPolicy | NodeReference;
}

/**
 * Every variant Offer of a ProductGroup carries the same shipping and return
 * policy. Define both nodes once (on the first Offer) with an `@id` and point
 * later Offers inside the same JSON-LD `<script>` graph at `{ "@id": "...#shipping-policy" }`
 * and `{ "@id": "...#return-policy" }`, matching Google Search Central's
 * documented `@id` policy-reference pattern for `Offer.shippingDetails` and
 * `Offer.hasMerchantReturnPolicy`. The expanded JSON-LD graph is identical,
 * while a 50-variant PDP avoids repeating ~1KB per variant in HTML and RSC.
 * Ids are page-scoped by the product URL, or by the product group id when the
 * URL is unknown, so two products on one page never share a node.
 * @see https://developers.google.com/search/docs/appearance/structured-data/product-variants
 * @see https://developers.google.com/search/docs/appearance/structured-data/merchant-listing#shipping
 */
export function buildSharedOfferPolicies(
  productUrl: URL | undefined,
  productGroupId: string,
  shippingDetails?: ProductSchemaShippingDetails,
  returnPolicy?: MerchantReturnPolicy,
  firstShippingIndex = 0
): (
  variantIndex: number,
  options?: { includeShipping?: boolean }
) => SharedOfferPolicies {
  const hasShipping =
    firstShippingIndex >= 0 &&
    (Array.isArray(shippingDetails)
      ? shippingDetails.length > 0
      : Boolean(shippingDetails));
  if (!hasShipping && !returnPolicy) {
    return () => ({});
  }

  const prefix = getProductScopedPrefix(productUrl, productGroupId);
  const shippingId = `${prefix}shipping-policy`;
  const returnPolicyId = `${prefix}return-policy`;

  const shippingDefinitions = !hasShipping
    ? undefined
    : Array.isArray(shippingDetails)
      ? shippingDetails.map((detail, index) => ({
          ...detail,
          '@id':
            shippingDetails.length === 1
              ? shippingId
              : `${shippingId}-${index + 1}`,
        }))
      : shippingDetails
        ? { ...shippingDetails, '@id': shippingId }
        : undefined;

  const shippingReferences = !hasShipping
    ? undefined
    : Array.isArray(shippingDetails)
      ? shippingDetails.map((_, index) => ({
          '@id':
            shippingDetails.length === 1
              ? shippingId
              : `${shippingId}-${index + 1}`,
        }))
      : { '@id': shippingId };

  const returnDefinition = returnPolicy
    ? { ...returnPolicy, '@id': returnPolicyId }
    : undefined;
  const returnReference = returnPolicy ? { '@id': returnPolicyId } : undefined;

  return (variantIndex, options) => {
    const includeShipping = options?.includeShipping !== false && hasShipping;
    const shippingField = !includeShipping
      ? undefined
      : variantIndex === firstShippingIndex
        ? shippingDefinitions
        : shippingReferences;
    const returnField = variantIndex === 0 ? returnDefinition : returnReference;

    return {
      ...(shippingField && { shippingDetails: shippingField }),
      ...(returnField && { hasMerchantReturnPolicy: returnField }),
    };
  };
}
