import { isKorapaySupportedCurrency } from '@baci/shared/lib';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';

export {
  openPayForMeCreditDirectPopup,
  type PayForMeInitializeResult,
  postPayForMeInitialize,
} from './pay-for-me-actions';

export type PayForMeSchedule = 'full' | 'installments';
export type PayForMeFullMethod =
  | 'paystack'
  | 'bank_transfer'
  | 'korapay'
  | 'juicyway';
export type PayForMeInstallmentMethod = 'credit_direct' | 'oxygen';
export type PayForMeMethod = PayForMeFullMethod | PayForMeInstallmentMethod;

export interface PayForMeAvailableOptions {
  fullMethods: PayForMeFullMethod[];
  installmentMethods: PayForMeInstallmentMethod[];
  oxygenBlockedReason: string | null;
}

const PAYSTACK_PLATFORM_FEE_CAP_KOBO = 205_000;

export function resolvePayForMeOptions(
  data: PayForMeRequestPayload
): PayForMeAvailableOptions {
  const isNgn = data.currency.trim().toUpperCase() === 'NGN';
  const amount = data.outstanding_balance;
  const amountKobo = Math.round(amount * 100);
  const paystackPlatformFeeKobo = Math.min(
    Math.round((amountKobo * 2) / 100),
    PAYSTACK_PLATFORM_FEE_CAP_KOBO
  );
  const retainedShippingKobo = Math.max(0, data.retained_shipping_kobo);
  const { capabilities } = data;
  const fullMethods: PayForMeFullMethod[] = [];
  const creditDirectActive =
    !data.oxygen_claimed &&
    data.payment_method !== 'oxygen' &&
    (data.payment_method === 'credit_direct' ||
      data.payment_status === 'bnpl_pending');

  if (!data.oxygen_claimed && !creditDirectActive) {
    const juicywayPending = Boolean(data.has_pending_juicyway_session);
    const paystackReady =
      isNgn &&
      capabilities.paystack_enabled &&
      capabilities.paystack_subaccount_configured &&
      amountKobo >= 100 &&
      paystackPlatformFeeKobo + retainedShippingKobo < amountKobo;
    if (paystackReady && !juicywayPending) fullMethods.push('paystack');
    if (
      paystackReady &&
      !juicywayPending &&
      capabilities.wallet_paystack_dva_enabled &&
      retainedShippingKobo === 0 &&
      (!data.has_gateway_attempt || Boolean(data.virtual_account))
    ) {
      fullMethods.push('bank_transfer');
    }
    if (
      capabilities.korapay_enabled &&
      isKorapaySupportedCurrency(data.currency) &&
      !juicywayPending
    ) {
      fullMethods.push('korapay');
    }
    if (
      isNgn &&
      capabilities.juicyway_enabled &&
      (!data.has_gateway_attempt ||
        Boolean(data.pending_crypto_payment) ||
        juicywayPending)
    ) {
      fullMethods.push('juicyway');
    }
  }

  const installmentMethods: PayForMeInstallmentMethod[] = [];
  let oxygenBlockedReason: string | null = null;

  const oxygenEnabledForStore =
    isNgn &&
    amount > 0 &&
    capabilities.oxygen_enabled &&
    (capabilities.oxygen_available || isOxygenStorefrontStagingEnabled());

  if (data.oxygen_claimed && !data.oxygen_claimed_by_me) {
    oxygenBlockedReason =
      'Another payer has already started an Oxygen plan for this order.';
  } else if (data.oxygen_claimed_by_me && isNgn && amount > 0) {
    // Keep claimed Oxygen sessions resumable even if the merchant disables
    // Oxygen or removes pilot admission after claim; claim RPC returns already_claimed.
    installmentMethods.push('oxygen');
  } else if (oxygenEnabledForStore) {
    if (creditDirectActive) {
      oxygenBlockedReason =
        'Oxygen is unavailable while a Credit Direct installment application is in progress.';
    } else if (data.has_local_credit) {
      oxygenBlockedReason =
        'Oxygen cannot be combined with store credit on this order.';
    } else if (
      data.has_gateway_attempt ||
      data.virtual_account ||
      data.pending_crypto_payment
    ) {
      oxygenBlockedReason =
        'Oxygen is unavailable after a bank transfer or card payment attempt has started.';
    } else {
      installmentMethods.push('oxygen');
    }
  }

  const creditDirectEligible =
    isNgn &&
    capabilities.credit_direct_enabled &&
    amount >= capabilities.credit_direct_min_amount &&
    amount <= capabilities.credit_direct_max_amount &&
    !data.oxygen_claimed &&
    !data.has_gateway_attempt &&
    !data.virtual_account &&
    !data.pending_crypto_payment;

  // Keep Credit Direct selectable when creditDirectActive so the original
  // applicant can resume the exact existing session if script loading failed
  // or the popup was closed; the server binds resume to the original email.
  if (creditDirectEligible || (creditDirectActive && isNgn && amount > 0)) {
    installmentMethods.push('credit_direct');
  }

  return { fullMethods, installmentMethods, oxygenBlockedReason };
}

export function getInitialPayForMeSelection(
  data: PayForMeRequestPayload,
  options: PayForMeAvailableOptions,
  initialMethod?: 'credit_direct' | null
): { schedule: PayForMeSchedule; method: PayForMeMethod | '' } {
  if (data.virtual_account && options.fullMethods.includes('bank_transfer')) {
    return { schedule: 'full', method: 'bank_transfer' };
  }
  if (
    (data.pending_crypto_payment || data.has_pending_juicyway_session) &&
    options.fullMethods.includes('juicyway')
  ) {
    return { schedule: 'full', method: 'juicyway' };
  }
  if (
    initialMethod === 'credit_direct' &&
    options.installmentMethods.includes('credit_direct')
  ) {
    return { schedule: 'installments', method: 'credit_direct' };
  }
  if (options.fullMethods.length > 0) {
    return { schedule: 'full', method: options.fullMethods[0] };
  }
  return {
    schedule: 'installments',
    method: options.installmentMethods[0] ?? '',
  };
}
