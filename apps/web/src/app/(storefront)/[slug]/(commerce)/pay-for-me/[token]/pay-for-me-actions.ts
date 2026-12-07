import { fetchWithCsrf } from '@/lib/api-client';
import { loadCreditDirectScript } from '@/lib/credit-direct-client';
import { prepareCreditDirectAmounts } from '@/lib/credit-direct-products';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';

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
    const normalizedPayerEmail = params.payerEmail.trim().toLowerCase();
    const signRes = await fetchWithCsrf(
      `/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/credit-direct/sign`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant_slug: params.merchantSlug,
          payer_email: normalizedPayerEmail,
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
      payerEmail?: string;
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
        customerEmail: signData.payerEmail ?? normalizedPayerEmail,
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
