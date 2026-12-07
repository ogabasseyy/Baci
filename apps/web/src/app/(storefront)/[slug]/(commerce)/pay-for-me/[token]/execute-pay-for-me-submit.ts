'use client';

import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';
import {
  openPayForMeCreditDirectPopup,
  type PayForMeFullMethod,
  postPayForMeInitialize,
} from './pay-for-me-options';

export async function runPayForMeCreditDirectSubmit(params: {
  data: PayForMeRequestPayload;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  onSuccess: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}): Promise<void> {
  await openPayForMeCreditDirectPopup({
    token: params.data.token,
    merchantSlug: params.data.merchant.slug,
    payerEmail: params.payerEmail,
    payerPhone: params.payerPhone,
    payerName: params.payerName,
    items: params.data.items,
    onSuccess: params.onSuccess,
    onClose: params.onClose,
    onError: params.onError,
  });
}

export async function runPayForMeFullMethodSubmit(params: {
  data: PayForMeRequestPayload;
  selectedMethod: PayForMeFullMethod;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  cryptoCurrency: 'USDT' | 'USDC';
  cryptoChain: 'TRX' | 'ETH' | 'MATIC' | 'AVAXC';
  onDvaReady: (dva: ActiveDvaState) => void;
  onCryptoReady: (crypto: ActiveCryptoState) => void;
  onRedirect: (url: string) => void;
}): Promise<void> {
  const json = await postPayForMeInitialize({
    token: params.data.token,
    body: {
      merchant_slug: params.data.merchant.slug,
      payer_name: params.payerName,
      payer_email: params.payerEmail,
      payer_phone: params.payerPhone,
      ...(params.selectedMethod === 'bank_transfer'
        ? { gateway: 'paystack', payment_type: 'dva' }
        : { gateway: params.selectedMethod }),
      ...(params.selectedMethod === 'juicyway'
        ? {
            crypto_currency: params.cryptoCurrency,
            crypto_chain: params.cryptoChain,
          }
        : {}),
    },
  });
  if (json.dva) {
    params.onDvaReady(json.dva);
    return;
  }
  if (json.crypto_payment?.address) {
    params.onCryptoReady({
      ...json.crypto_payment,
      reference: json.reference ?? '',
    });
    return;
  }
  const redirectUrl = json.authorization_url || json.checkout_url;
  if (redirectUrl) {
    params.onRedirect(redirectUrl);
    return;
  }
  throw new Error('Payment provider did not return a checkout link.');
}
