import { isKorapaySupportedCurrency } from '@baci/shared/lib';
import type { MobilePayForMeRequest } from './pay-for-me-api';

const PAYSTACK_PLATFORM_FEE_CAP_KOBO = 205_000;

export function resolveMobilePayForMeOptions(data: MobilePayForMeRequest) {
  const isNgn = data.currency.trim().toUpperCase() === 'NGN';
  const amount = data.outstanding_balance;
  const amountKobo = Math.round(amount * 100);
  const paystackPlatformFeeKobo = Math.min(
    Math.round((amountKobo * 2) / 100),
    PAYSTACK_PLATFORM_FEE_CAP_KOBO
  );
  const retainedShippingKobo = Math.max(0, data.retained_shipping_kobo);
  const { capabilities } = data;
  const fullMethods: Array<
    'paystack' | 'bank_transfer' | 'korapay' | 'juicyway'
  > = [];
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
    if (!juicywayPending && paystackReady) {
      fullMethods.push('paystack');
    }
    if (
      !juicywayPending &&
      paystackReady &&
      capabilities.wallet_paystack_dva_enabled &&
      retainedShippingKobo === 0 &&
      (!data.has_gateway_attempt || Boolean(data.virtual_account))
    ) {
      fullMethods.push('bank_transfer');
    }
    if (
      !juicywayPending &&
      capabilities.korapay_enabled &&
      isKorapaySupportedCurrency(data.currency)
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

  const installmentMethods: Array<'oxygen' | 'credit_direct'> = [];
  let oxygenBlockedReason: string | null = null;
  const oxygenEnabled =
    isNgn &&
    amount > 0 &&
    capabilities.oxygen_enabled &&
    capabilities.oxygen_available;
  if (data.oxygen_claimed && !data.oxygen_claimed_by_me) {
    oxygenBlockedReason =
      'Another payer has already started an Oxygen plan for this order.';
  } else if (data.oxygen_claimed_by_me && isNgn && amount > 0) {
    installmentMethods.push('oxygen');
  } else if (oxygenEnabled) {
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
  if (creditDirectEligible || (creditDirectActive && isNgn && amount > 0)) {
    installmentMethods.push('credit_direct');
  }

  return { fullMethods, installmentMethods, oxygenBlockedReason };
}

export function formatPayForMeAmount(amount: number, currency: string): string {
  const safeCurrency = (currency || 'NGN').trim().toUpperCase();
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(safeCurrency === 'NGN' ? 'en-NG' : 'en-US', {
      style: 'currency',
      currency: safeCurrency,
      minimumFractionDigits: safeCurrency === 'NGN' ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(safeAmount);
  } catch {
    return `${safeCurrency} ${safeAmount.toLocaleString()}`;
  }
}

export function getPayForMeCtaLabel(params: {
  selectedMethod: string;
  amountText: string;
  isVerifyingPayment: boolean;
  hasTransferInstructions: boolean;
}): string {
  if (params.isVerifyingPayment) return 'Confirming payment...';
  if (params.hasTransferInstructions) return 'Waiting for transfer...';
  if (params.selectedMethod === 'oxygen') return 'Continue with Oxygen';
  if (params.selectedMethod === 'credit_direct') {
    return 'Continue with Credit Direct';
  }
  if (params.selectedMethod === 'bank_transfer') {
    return 'Get Bank Transfer Account';
  }
  return `Pay ${params.amountText} Now`;
}

export function getInitialMobilePayForMeSelection(
  data: MobilePayForMeRequest,
  options: ReturnType<typeof resolveMobilePayForMeOptions>
): {
  schedule: 'full' | 'installments';
  method:
    | 'paystack'
    | 'bank_transfer'
    | 'korapay'
    | 'juicyway'
    | 'oxygen'
    | 'credit_direct'
    | '';
} {
  if (data.virtual_account && options.fullMethods.includes('bank_transfer')) {
    return { schedule: 'full', method: 'bank_transfer' };
  }
  if (
    (data.pending_crypto_payment || data.has_pending_juicyway_session) &&
    options.fullMethods.includes('juicyway')
  ) {
    return { schedule: 'full', method: 'juicyway' };
  }
  return {
    schedule: options.fullMethods.length > 0 ? 'full' : 'installments',
    method: options.fullMethods[0] ?? options.installmentMethods[0] ?? '',
  };
}

export function reconcileMobilePayForMeSelection(
  next: MobilePayForMeRequest,
  currentMethod: string
): {
  schedule: 'full' | 'installments';
  method:
    | 'paystack'
    | 'bank_transfer'
    | 'korapay'
    | 'juicyway'
    | 'oxygen'
    | 'credit_direct'
    | '';
} | null {
  const nextOptions = resolveMobilePayForMeOptions(next);
  const nextMethods = [
    ...nextOptions.fullMethods,
    ...nextOptions.installmentMethods,
  ];
  if (currentMethod && nextMethods.includes(currentMethod as never)) {
    return null;
  }
  return {
    schedule: nextOptions.fullMethods.length > 0 ? 'full' : 'installments',
    method:
      nextOptions.fullMethods[0] ?? nextOptions.installmentMethods[0] ?? '',
  };
}

export function shouldPollMobilePayForMe(params: {
  data: MobilePayForMeRequest;
  isActionable: boolean;
  isVerifyingPayment: boolean;
  hasTransferInstructions: boolean;
  pollAfterCreditDirect: boolean;
}): boolean {
  const isBnplPending = params.data.payment_status === 'bnpl_pending';
  return (
    (!params.data.is_paid &&
      !params.data.is_cancelled &&
      (params.isVerifyingPayment ||
        isBnplPending ||
        params.hasTransferInstructions)) ||
    (params.isActionable && params.pollAfterCreditDirect)
  );
}

export function shouldResetMobilePayForMePolling(
  next: MobilePayForMeRequest,
  verifyingReference: string | null
): boolean {
  return (
    next.is_paid ||
    next.is_cancelled ||
    (next.is_expired &&
      next.payment_status !== 'bnpl_pending' &&
      !next.virtual_account &&
      !next.pending_crypto_payment &&
      !verifyingReference)
  );
}
