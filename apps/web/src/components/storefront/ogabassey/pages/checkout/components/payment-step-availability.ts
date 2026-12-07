import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import type { PaymentMethod } from '../types';

const DEFAULT_KLUMP_MIN_AMOUNT = 10_000;
const DEFAULT_KLUMP_MAX_AMOUNT = 1_000_000;
// Mirrors the server-side BNPL bounds enforced by /api/payments/credit-direct/sign
// so the UI never offers Credit Direct for an amount the gateway will reject.
const DEFAULT_CREDIT_DIRECT_MIN_AMOUNT = 5_000;
const DEFAULT_CREDIT_DIRECT_MAX_AMOUNT = 5_000_000;

export interface FeatureSettings {
  paystack_enabled?: boolean;
  korapay_enabled?: boolean;
  juicyway_enabled?: boolean;
  pay_on_delivery_enabled?: boolean;
  credpal_enabled?: boolean;
  credit_direct_enabled?: boolean;
  credit_direct_min_amount?: number | string | null;
  credit_direct_max_amount?: number | string | null;
  klump_enabled?: boolean;
  klump_min_amount?: number | string | null;
  klump_max_amount?: number | string | null;
  wallet_paystack_dva_enabled?: boolean;
}

/**
 * NGN-only charge rails (mirrors `resolveChargeCurrency`'s gateway support):
 * Juicyway, CredPal, Credit Direct, and Klump can only ever charge Nigerian
 * Naira, so they must not be offered on a non-NGN checkout. A missing or
 * malformed currency fails closed, matching the Klump/Credit Direct
 * precedent below.
 */
export function isNgnChargeCurrency(currency?: string | null): boolean {
  return (
    typeof currency === 'string' && currency.trim().toUpperCase() === 'NGN'
  );
}

function isOxygenEligible(input: { oxygenAllowed: boolean; currency?: string | null; orderAmount?: number; payableAmount: number }): boolean {
  return (
    (input.oxygenAllowed || isOxygenStorefrontStagingEnabled()) &&
    isNgnChargeCurrency(input.currency) &&
    Number.isFinite(input.payableAmount) &&
    input.payableAmount > 0
  );
}

function toAmountLimit(
  value: number | string | null | undefined,
  fallback: number,
): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return fallback;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return fallback;
}

export function isKlumpEligible(_input: {
  featureSettings?: FeatureSettings | null;
  currency?: string | null;
  orderAmount?: number;
  payableAmount: number;
}): boolean {
  // Klump has been retired from active storefront checkout; installments are
  // powered by Oxygen and Credit Direct.
  return false;
}

export function isCreditDirectEligible({
  featureSettings,
  currency,
  payableAmount,
}: {
  featureSettings?: FeatureSettings | null;
  currency?: string | null;
  orderAmount?: number;
  payableAmount: number;
}): boolean {
  if (featureSettings?.credit_direct_enabled !== true) {
    return false;
  }

  if (!isNgnChargeCurrency(currency)) {
    return false;
  }

  if (!Number.isFinite(payableAmount) || payableAmount <= 0) {
    return false;
  }

  const minAmount = toAmountLimit(
    featureSettings.credit_direct_min_amount,
    DEFAULT_CREDIT_DIRECT_MIN_AMOUNT,
  );
  const maxAmount = toAmountLimit(
    featureSettings.credit_direct_max_amount,
    DEFAULT_CREDIT_DIRECT_MAX_AMOUNT,
  );

  return payableAmount >= minAmount && payableAmount <= maxAmount;
}

export function isPaymentMethodAvailable({
  paymentMethod,
  paystackCheckoutAvailable,
  korapayCheckoutAvailable,
  bankTransferCheckoutAvailable,
  redvaultAvailable = false,
  featureSettings,
  currency,
  orderAmount,
  payableAmount,
  oxygenAllowed = false,
  podEligible = true,
  podLoading = false,
}: {
  paymentMethod: PaymentMethod;
  paystackCheckoutAvailable: boolean;
  korapayCheckoutAvailable: boolean;
  bankTransferCheckoutAvailable: boolean;
  redvaultAvailable?: boolean;
  featureSettings?: FeatureSettings | null;
  currency?: string | null;
  orderAmount: number;
  payableAmount: number;
  oxygenAllowed?: boolean;
  podEligible?: boolean;
  podLoading?: boolean;
}): boolean {
  switch (paymentMethod) {
    case 'oxygen':
      return isOxygenEligible({ oxygenAllowed, currency, payableAmount, orderAmount });
    case 'paystack':
      return paystackCheckoutAvailable;
    case 'uba_redvault':
      return redvaultAvailable;
    case 'bank_transfer':
      return bankTransferCheckoutAvailable;
    case 'korapay':
      return korapayCheckoutAvailable;
    case 'juicyway':
      // NGN-only rail: the fiat leg converts from NGN kobo, so a non-NGN
      // order must never be offered Juicyway (see resolveChargeCurrency).
      return (
        featureSettings?.juicyway_enabled === true &&
        isNgnChargeCurrency(currency)
      );
    case 'pod':
      return (
        featureSettings?.pay_on_delivery_enabled === true &&
        podEligible &&
        !podLoading
      );
    case 'credpal':
      return false;
    case 'credit_direct':
      return isCreditDirectEligible({
        featureSettings,
        currency,
        orderAmount,
        payableAmount,
      });
    case 'klump':
      return false;
    case 'invoice':
      return true;
    case 'payforme': {
      const hasFullPayerRail =
        paystackCheckoutAvailable ||
        bankTransferCheckoutAvailable ||
        korapayCheckoutAvailable ||
        (featureSettings?.juicyway_enabled === true &&
          isNgnChargeCurrency(currency));
      const hasInstallmentPayerRail =
        isOxygenEligible({
          oxygenAllowed,
          currency,
          payableAmount,
          orderAmount,
        }) ||
        isCreditDirectEligible({
          featureSettings,
          currency,
          orderAmount,
          payableAmount,
        });
      return (
        Number.isFinite(payableAmount) &&
        payableAmount > 0 &&
        (hasFullPayerRail || hasInstallmentPayerRail)
      );
    }
    case '':
    default:
      return false;
  }
}

export function hasAnyInstallmentOption({
  featureSettings,
  currency,
  orderAmount,
  payableAmount,
  oxygenAllowed = false,
}: {
  featureSettings?: FeatureSettings | null;
  currency?: string | null;
  orderAmount: number;
  payableAmount: number;
  oxygenAllowed?: boolean;
}): boolean {
  return Boolean(
    isOxygenEligible({ oxygenAllowed, currency, payableAmount, orderAmount }) ||
      isCreditDirectEligible({
        featureSettings,
        currency,
        orderAmount,
        payableAmount,
      }) ||
      isKlumpEligible({
        featureSettings,
        currency,
        orderAmount,
        payableAmount,
      }),
  );
}
