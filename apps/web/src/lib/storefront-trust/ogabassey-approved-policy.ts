import type { MerchantTrustProfileDraft } from '@baci/shared';
// The subpath keeps the shared barrel (and zod) out of the footer client bundle.
import {
  OGABASSEY_RETURN_SUMMARY,
  OGABASSEY_WARRANTY_SUMMARY,
} from '@baci/shared/storefront/ogabassey-care';
import type { MerchantTrustProfileSource } from './merchant-trust-profile-types';

// Owner-approved on 2026-10-25 and updated with return method/fees & GIGL
// delivery windows. Keep this versioned contract shared by policy pages,
// shopping feeds and structured data; do not revive stale template copy.
export const OGABASSEY_RETURN_WINDOW_DAYS = 14;
export const OGABASSEY_RETURN_METHOD = 'in_store' as const;
export const OGABASSEY_RETURN_FEES = 'free' as const;
export const OGABASSEY_RETURN_POLICY_SUMMARY = OGABASSEY_RETURN_SUMMARY;
export const OGABASSEY_WARRANTY_POLICY_SUMMARY = OGABASSEY_WARRANTY_SUMMARY;
// Owner-confirmed on 2026-11-05: shipping is paid and fulfilled with GIG Logistics.
export const OGABASSEY_SHIPPING_POLICY_SUMMARY =
  'Delivery is handled by GIG Logistics. Shipping is paid, with the delivery fee calculated and confirmed at checkout for your destination. Shipping is not free.';
export const OGABASSEY_SHIPPING_REGIONS = ['NG'] as const;
export const OGABASSEY_SHIPPING_HANDLING_DAYS_MIN = 0;
export const OGABASSEY_SHIPPING_HANDLING_DAYS_MAX = 1;
export const OGABASSEY_SHIPPING_TRANSIT_DAYS_MIN = 1;
export const OGABASSEY_SHIPPING_TRANSIT_DAYS_MAX = 5;

function resolveValidDayPair(
  min: number | null | undefined,
  max: number | null | undefined,
  fallbackMin: number,
  fallbackMax: number
): [number, number] {
  if (
    typeof min === 'number' &&
    typeof max === 'number' &&
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min >= 0 &&
    min <= max
  ) {
    return [min, max];
  }

  return [fallbackMin, fallbackMax];
}

export function buildOgabasseyApprovedPolicyDraft(
  merchant: MerchantTrustProfileSource
): MerchantTrustProfileDraft {
  const draft = merchant.trust_profile ?? {};
  // A reusable template and request URL are not merchant identity.
  if (merchant.slug !== 'ogabassey') return draft;

  const [handlingDaysMin, handlingDaysMax] = resolveValidDayPair(
    draft.shipping_policy?.handling_days_min,
    draft.shipping_policy?.handling_days_max,
    OGABASSEY_SHIPPING_HANDLING_DAYS_MIN,
    OGABASSEY_SHIPPING_HANDLING_DAYS_MAX
  );
  const [transitDaysMin, transitDaysMax] = resolveValidDayPair(
    draft.shipping_policy?.transit_days_min,
    draft.shipping_policy?.transit_days_max,
    OGABASSEY_SHIPPING_TRANSIT_DAYS_MIN,
    OGABASSEY_SHIPPING_TRANSIT_DAYS_MAX
  );

  return {
    ...draft,
    return_policy: {
      summary: OGABASSEY_RETURN_POLICY_SUMMARY,
      window_days: OGABASSEY_RETURN_WINDOW_DAYS,
      return_method: OGABASSEY_RETURN_METHOD,
      return_fees: OGABASSEY_RETURN_FEES,
    },
    warranty_policy: { summary: OGABASSEY_WARRANTY_POLICY_SUMMARY },
    shipping_policy: {
      ...draft.shipping_policy,
      summary: OGABASSEY_SHIPPING_POLICY_SUMMARY,
      regions: [...OGABASSEY_SHIPPING_REGIONS],
      shipping_fee_type: 'calculated',
      handling_days_min: handlingDaysMin,
      handling_days_max: handlingDaysMax,
      transit_days_min: transitDaysMin,
      transit_days_max: transitDaysMax,
    },
  };
}
