import { isKorapaySupportedCurrency } from '@baci/shared/lib';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { fetchWithCsrf } from '@/lib/api-client';
import { loadCreditDirectScript } from '@/lib/credit-direct-client';
import { prepareCreditDirectAmounts } from '@/lib/credit-direct-products';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';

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

export function resolvePayForMeOptions(
  data: PayForMeRequestPayload
): PayForMeAvailableOptions {
  const isNgn = data.currency.trim().toUpperCase() === 'NGN';
  const amount = data.outstanding_balance;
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
      capabilities.paystack_subaccount_configured;
    if (paystackReady && !juicywayPending) fullMethods.push('paystack');
    if (
      paystackReady &&
      !juicywayPending &&
      capabilities.wallet_paystack_dva_enabled &&
      data.retained_shipping_kobo === 0 &&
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

  if (oxygenEnabledForStore) {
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

async function recordPayForMeCreditDirectClientCompletion(params: {
  token: string;
  merchantSlug: string;
  sessionId: string;
  checkoutTransactionId: string | null;
}): Promise<void> {
  try {
    await fetchWithCsrf(
      `/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/credit-direct/client-completion`,
      {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant_slug: params.merchantSlug,
          sessionId: params.sessionId,
          ...(params.checkoutTransactionId
            ? { checkoutTransactionId: params.checkoutTransactionId }
            : {}),
        }),
      }
    );
  } catch {
    // Best-effort reconciliation handoff; polling and signed webhook remain authoritative.
  }
}

export interface PayForMeInitializeResult {
  error?: string;
  authorization_url?: string;
  checkout_url?: string;
  dva?: ActiveDvaState;
  crypto_payment?: Omit<ActiveCryptoState, 'reference'>;
  reference?: string;
}

export async function postPayForMeInitialize(params: {
  token: string;
  body: Record<string, unknown>;
}): Promise<PayForMeInitializeResult> {
  const res = await fetchWithCsrf(
    `/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/initialize`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.body),
    }
  );
  const json = (await res
    .json()
    .catch(() => null)) as PayForMeInitializeResult | null;
  if (!res.ok) throw new Error(json?.error || 'Could not initialize payment.');
  return json ?? {};
}

export async function openPayForMeCreditDirectPopup(params: {
  token: string;
  merchantSlug: string;
  payerEmail: string;
  payerPhone: string;
  payerName: string;
  items: PayForMeRequestPayload['items'];
  onSuccess: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}): Promise<void> {
  try {
    const signRes = await fetchWithCsrf(
      `/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/credit-direct/sign`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant_slug: params.merchantSlug,
          payer_email: params.payerEmail,
          payer_name: params.payerName,
          payer_phone: params.payerPhone,
        }),
      }
    );

    const signData = (await signRes.json().catch(() => null)) as {
      signature?: string;
      publicKey?: string;
      sessionId?: string;
      isLive?: boolean;
      amount?: number;
      orderId?: string;
      error?: string;
    } | null;

    if (
      !signRes.ok ||
      !signData?.signature ||
      !signData.publicKey ||
      !signData.sessionId ||
      !signData.orderId ||
      typeof signData.amount !== 'number' ||
      signData.amount <= 0
    ) {
      throw new Error(
        signData?.error || 'Unable to start Credit Direct right now.'
      );
    }

    await loadCreditDirectScript();
    if (!window.Connect) {
      throw new Error('Credit Direct checkout failed to load.');
    }

    const { products, totalAmount } = prepareCreditDirectAmounts(
      params.items.map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
      })),
      signData.amount
    );

    let completed = false;
    const checkout = new window.Connect({
      publicKey: signData.publicKey,
      signature: signData.signature,
      isLive: Boolean(signData.isLive),
      transaction: {
        totalAmount,
        customerEmail: params.payerEmail,
        customerPhone: params.payerPhone,
        sessionId: signData.sessionId,
        metaData: signData.orderId,
        products,
      },
      onSuccess: (response) => {
        completed = true;
        const checkoutTransactionId =
          typeof response?.checkoutTransactionId === 'string' &&
          response.checkoutTransactionId.trim().length > 0
            ? response.checkoutTransactionId.trim()
            : null;
        void recordPayForMeCreditDirectClientCompletion({
          token: params.token,
          merchantSlug: params.merchantSlug,
          sessionId: signData.sessionId ?? '',
          checkoutTransactionId,
        });
        params.onSuccess();
      },
      onClose: () => {
        if (!completed) params.onClose();
      },
      onPopup: () => {
        // Popup open lifecycle is tracked via onSuccess and onClose.
      },
    });

    checkout.setup();
    checkout.open();
  } catch (error) {
    params.onError(
      error instanceof Error
        ? error.message
        : 'Unable to start Credit Direct checkout.'
    );
  }
}
