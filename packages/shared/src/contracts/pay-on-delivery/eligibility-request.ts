import {
  type PartitionedPayOnDeliveryCart,
  type PayOnDeliveryCartItemLike,
  partitionCartByPayOnDelivery,
} from './cart-groups';
import type { PayOnDeliveryDestinationInput } from './locations';
import type { PayOnDeliveryEligibilityResult } from './policy';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PayOnDeliveryEligibilitySourceItem {
  productId?: string | null;
  variantId?: string | null;
  offerId?: string | null;
  condition?: string | null;
  quantity?: number | null;
  price?: number | null;
  negotiatedPrice?: number | null;
  negotiationStatus?: 'pending' | 'accepted' | 'rejected' | string | null;
}

export interface NormalizedPayOnDeliveryEligibilityItem {
  productId: string;
  variantId: string | null;
  offerId?: string;
  condition?: string;
  quantity: number;
  negotiatedPrice: number | null;
}

export interface BuildPayOnDeliveryEligibilityRequestOptions {
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currency?: string | null;
  discountAmount?: number;
  destination?: PayOnDeliveryDestinationInput | null;
  items: readonly PayOnDeliveryEligibilitySourceItem[];
}

export interface PayOnDeliveryEligibilityRequestDescriptor {
  normalizedItems: NormalizedPayOnDeliveryEligibilityItem[];
  hasEvaluableItems: boolean;
  requestBody: string;
  requestKey: string;
}

export interface PayOnDeliveryEligibilityResultState {
  key: string;
  eligibility: PayOnDeliveryEligibilityResult | null;
  failed: boolean;
}

export interface ResolvedPayOnDeliveryEligibilityState<T> {
  loading: boolean;
  failed: boolean;
  hasEvaluableItems: boolean;
  eligibility: PayOnDeliveryEligibilityResult | null;
  partitioned: PartitionedPayOnDeliveryCart<T>;
}

/**
 * Normalizes cart items for POD eligibility checks, strips unaccepted
 * negotiation prices, and builds both the server request payload and the
 * cache-invalidation fingerprint (including catalog pricing revision).
 */
export function buildPayOnDeliveryEligibilityRequest({
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currency,
  discountAmount = 0,
  destination,
  items,
}: BuildPayOnDeliveryEligibilityRequestOptions): PayOnDeliveryEligibilityRequestDescriptor {
  const normalizedItems: NormalizedPayOnDeliveryEligibilityItem[] = items
    .map((item) => {
      const productId = (item.productId ?? '').trim().toLowerCase();
      const rawVariantId = (item.variantId ?? '').trim();
      const rawOfferId = (item.offerId ?? '').trim();
      const rawCondition =
        typeof item.condition === 'string' ? item.condition.trim() : '';
      const rawQuantity =
        typeof item.quantity === 'number' && Number.isFinite(item.quantity)
          ? item.quantity
          : 1;
      const negotiatedPrice =
        typeof item.negotiatedPrice === 'number' &&
        Number.isFinite(item.negotiatedPrice) &&
        item.negotiatedPrice >= 0 &&
        item.negotiationStatus !== 'pending' &&
        item.negotiationStatus !== 'rejected'
          ? item.negotiatedPrice
          : null;

      return {
        productId,
        variantId: UUID_REGEX.test(rawVariantId)
          ? rawVariantId.toLowerCase()
          : null,
        ...(UUID_REGEX.test(rawOfferId)
          ? { offerId: rawOfferId.toLowerCase() }
          : {}),
        ...(rawCondition.length > 0 ? { condition: rawCondition } : {}),
        quantity: Math.max(1, Math.floor(rawQuantity || 1)),
        negotiatedPrice,
      };
    })
    .filter((item) => UUID_REGEX.test(item.productId));

  const hasEvaluableItems = normalizedItems.length > 0;
  const trimmedMerchantId = (merchantId ?? '').trim();
  const hasValidMerchantId = UUID_REGEX.test(trimmedMerchantId);
  const trimmedMerchantSlug = (merchantSlug ?? '').trim();
  const normalizedCurrency = currency?.trim().toUpperCase() || null;

  const pricingRevision = items
    .map((item) =>
      typeof item.price === 'number' && Number.isFinite(item.price)
        ? String(item.price)
        : ''
    )
    .join(',');

  const normalizedDestination = (() => {
    if (!destination) return null;
    const deliveryMethod = destination.deliveryMethod?.trim() || undefined;
    const country = destination.country?.trim() || undefined;
    const state = destination.state?.trim() || undefined;
    const countryCode =
      destination.countryCode?.trim().toUpperCase() || undefined;
    const subdivisionCode =
      destination.subdivisionCode?.trim().toUpperCase() || undefined;
    if (
      !deliveryMethod &&
      !country &&
      !state &&
      !countryCode &&
      !subdivisionCode
    ) {
      return null;
    }
    return {
      ...(deliveryMethod ? { deliveryMethod } : {}),
      ...(country ? { country } : {}),
      ...(state ? { state } : {}),
      ...(countryCode ? { countryCode } : {}),
      ...(subdivisionCode ? { subdivisionCode } : {}),
    };
  })();

  const requestBody =
    podMasterEnabled &&
    (hasValidMerchantId || Boolean(trimmedMerchantSlug)) &&
    hasEvaluableItems
      ? JSON.stringify({
          ...(hasValidMerchantId
            ? { merchantId: trimmedMerchantId.toLowerCase() }
            : {}),
          ...(trimmedMerchantSlug ? { merchantSlug: trimmedMerchantSlug } : {}),
          ...(normalizedCurrency ? { currency: normalizedCurrency } : {}),
          discountAmount,
          ...(normalizedDestination
            ? { destination: normalizedDestination }
            : {}),
          items: normalizedItems,
        })
      : '';

  // Include catalog pricing revision in the invalidation fingerprint so in-place
  // cart price refreshes recheck eligibility while prices stay server-resolved.
  const requestKey = requestBody ? `${requestBody}|${pricingRevision}` : '';

  return {
    normalizedItems,
    hasEvaluableItems,
    requestBody,
    requestKey,
  };
}

/**
 * Synchronously resolves loading/failed/eligibility/partition state from the
 * current requestKey and cached result state, preventing stale responses from
 * classifying items or unblocking scoped checkout after cart inputs change.
 */
export function resolvePayOnDeliveryEligibilityState<
  T extends PayOnDeliveryCartItemLike,
>({
  items,
  podMasterEnabled,
  requestKey,
  hasEvaluableItems,
  resultState,
}: {
  items: readonly T[];
  podMasterEnabled: boolean;
  requestKey: string;
  hasEvaluableItems: boolean;
  resultState: PayOnDeliveryEligibilityResultState | null;
}): ResolvedPayOnDeliveryEligibilityState<T> {
  const matchesCurrentRequest =
    Boolean(requestKey) && resultState?.key === requestKey;
  const eligibility = matchesCurrentRequest ? resultState.eligibility : null;
  const failed = matchesCurrentRequest ? resultState.failed : false;
  const loading = Boolean(requestKey) && !matchesCurrentRequest;

  const partitioned = partitionCartByPayOnDelivery(
    items,
    eligibility?.itemEligibility,
    podMasterEnabled
  );

  return {
    loading,
    failed,
    hasEvaluableItems,
    eligibility,
    partitioned,
  };
}
