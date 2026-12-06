import type { MobilePayForMeRequest } from './pay-for-me-api';

export function resolveMobilePayForMeOptions(data: MobilePayForMeRequest) {
  const isNgn = data.currency.trim().toUpperCase() === 'NGN';
  const amount = data.outstanding_balance;
  const { capabilities } = data;
  const fullMethods: Array<
    'paystack' | 'bank_transfer' | 'korapay' | 'juicyway'
  > = [];
  const creditDirectActive =
    data.payment_method === 'credit_direct' ||
    data.payment_status === 'bnpl_pending';

  if (!data.oxygen_claimed && !creditDirectActive) {
    if (
      isNgn &&
      capabilities.paystack_enabled &&
      capabilities.paystack_subaccount_configured
    ) {
      fullMethods.push('paystack');
    }
    if (
      isNgn &&
      capabilities.paystack_enabled &&
      capabilities.paystack_subaccount_configured &&
      capabilities.wallet_paystack_dva_enabled &&
      data.retained_shipping_kobo === 0 &&
      (!data.has_gateway_attempt || Boolean(data.virtual_account))
    ) {
      fullMethods.push('bank_transfer');
    }
    if (capabilities.korapay_enabled) fullMethods.push('korapay');
    if (
      isNgn &&
      capabilities.juicyway_enabled &&
      (!data.has_gateway_attempt || Boolean(data.pending_crypto_payment))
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
  if (oxygenEnabled) {
    if (creditDirectActive) {
      oxygenBlockedReason =
        'Oxygen is unavailable while a Credit Direct installment application is in progress.';
    } else if (data.oxygen_claimed && !data.oxygen_claimed_by_me) {
      oxygenBlockedReason =
        'Another payer has already started an Oxygen plan for this order.';
    } else if (data.has_local_credit) {
      oxygenBlockedReason =
        'Oxygen cannot be combined with store credit on this order.';
    } else if (
      !data.oxygen_claimed_by_me &&
      (data.has_gateway_attempt ||
        Boolean(data.virtual_account) ||
        Boolean(data.pending_crypto_payment))
    ) {
      oxygenBlockedReason =
        'Oxygen is unavailable after a bank transfer or card payment attempt has started.';
    } else {
      installmentMethods.push('oxygen');
    }
  }
  if (
    isNgn &&
    capabilities.credit_direct_enabled &&
    amount >= capabilities.credit_direct_min_amount &&
    amount <= capabilities.credit_direct_max_amount &&
    !data.oxygen_claimed &&
    !data.has_gateway_attempt &&
    !data.virtual_account &&
    !data.pending_crypto_payment
  ) {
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
