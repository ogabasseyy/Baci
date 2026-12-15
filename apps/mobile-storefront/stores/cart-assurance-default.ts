import {
  isAccessoryOrGiftItem,
  isAssuranceEligibleItem,
} from '@baci/shared/insurance';
import {
  resolveAddedLineAssurance,
  shouldDeferAssuranceDefault,
} from '@baci/shared/lib';
import { nativeAssurancePolicy } from './cart-assurance-config';

type AssuranceRelevantLine = {
  brand?: string | null;
  category?: string | null;
  category_slug?: string | null;
  hasAssurance?: boolean;
  name?: string | null;
  negotiatedPrice?: number | null;
  price?: number | null;
  voucher_token?: string;
  voucher_award_id?: string;
};

function isLineIneligibleForAssuranceDefault(
  item: AssuranceRelevantLine
): boolean {
  const input = {
    brand: item.brand,
    category: item.category,
    categorySlug: item.category_slug,
    name: item.name,
    negotiatedPrice: item.negotiatedPrice,
    price: item.price,
    voucher_award_id: item.voucher_award_id,
    voucher_token: item.voucher_token,
  };
  if (isAccessoryOrGiftItem(input)) {
    return true;
  }
  const effectivePrice = item.negotiatedPrice ?? item.price;
  return typeof effectivePrice === 'number' && !isAssuranceEligibleItem(input);
}

export function isNativeLineAssuranceEligible(
  item: AssuranceRelevantLine,
  effectivePrice?: number | null
): boolean {
  return !isLineIneligibleForAssuranceDefault({
    ...item,
    ...(effectivePrice !== undefined
      ? { negotiatedPrice: effectivePrice }
      : {}),
  });
}

export function resolveNativeAddedLineAssurance(
  item: AssuranceRelevantLine
): boolean {
  if (
    item.hasAssurance === undefined &&
    isLineIneligibleForAssuranceDefault(item)
  ) {
    return false;
  }
  const resolved = resolveAddedLineAssurance(item.hasAssurance, undefined, {
    ...nativeAssurancePolicy(),
    hasQuizVoucher: Boolean(item.voucher_award_id || item.voucher_token),
  });
  return resolved ?? false;
}

/**
 * True when the line defaulted off only because the live
 * shipping-insurance setting had not loaded yet. The add stamps the line
 * so the settings warm-up can reconcile it once known, instead of the
 * unknown-at-add state permanently opting the line out.
 */
export function resolveNativeAddedLinePendingSetting(
  item: AssuranceRelevantLine
): boolean {
  if (
    item.hasAssurance === undefined &&
    isLineIneligibleForAssuranceDefault(item)
  ) {
    return false;
  }
  return shouldDeferAssuranceDefault(item.hasAssurance, {
    ...nativeAssurancePolicy(),
    hasQuizVoucher: Boolean(item.voucher_award_id || item.voucher_token),
  });
}
