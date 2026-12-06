'use client';

import { useState } from 'react';
import { fetchWithCsrf } from '@/lib/api-client';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';
import {
  getInitialPayForMeMethod,
  openPayForMeCreditDirectPopup,
  type PayForMeMethod,
  type PayForMeSchedule,
  resolvePayForMeOptions,
} from './pay-for-me-options';
import { usePayForMePolling } from './use-pay-for-me-polling';

export function usePayForMePayment({
  initialData,
  initialReference,
  basePath,
}: {
  initialData: PayForMeRequestPayload;
  initialReference: string | null;
  basePath: string;
}) {
  const [data, setData] = useState(initialData);
  const options = resolvePayForMeOptions(data);
  const [schedule, setSchedule] = useState<PayForMeSchedule>(
    options.fullMethods.length > 0 ? 'full' : 'installments'
  );
  const [selectedMethod, setSelectedMethod] = useState<PayForMeMethod | ''>(
    () => getInitialPayForMeMethod(initialData, options)
  );
  const [payerName, setPayerName] = useState(initialData.payer_name ?? '');
  const [payerEmail, setPayerEmail] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [cryptoCurrency, setCryptoCurrency] = useState<'USDT' | 'USDC'>('USDT');
  const [cryptoChain, setCryptoChain] = useState<
    'TRX' | 'ETH' | 'MATIC' | 'AVAXC'
  >('TRX');
  const [activeDva, setActiveDva] = useState<ActiveDvaState | null>(
    initialData.virtual_account
  );
  const [activeCrypto, setActiveCrypto] = useState<ActiveCryptoState | null>(
    initialData.pending_crypto_payment ?? null
  );
  const [showOxygenSignIn, setShowOxygenSignIn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [verifyingStatus, setVerifyingStatus] = useState<
    'idle' | 'verifying' | 'failed'
  >(initialReference && !initialData.is_paid ? 'verifying' : 'idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  usePayForMePolling({
    data,
    initialReference,
    verifyingStatus,
    activeDva,
    activeCrypto,
    onRefresh: (next) => {
      setData(next);
      setActiveDva(next.virtual_account);
      if ('pending_crypto_payment' in next) {
        setActiveCrypto(next.pending_crypto_payment ?? null);
      }
      if (next.is_paid || next.is_cancelled || next.is_expired) {
        setVerifyingStatus('idle');
      }
      const nextOpts = resolvePayForMeOptions(next);
      const validNext: PayForMeMethod[] = [
        ...nextOpts.fullMethods,
        ...nextOpts.installmentMethods,
      ];
      if (!selectedMethod || !validNext.includes(selectedMethod)) {
        setSchedule(nextOpts.fullMethods.length > 0 ? 'full' : 'installments');
        setSelectedMethod(
          nextOpts.fullMethods[0] ?? nextOpts.installmentMethods[0] ?? ''
        );
      }
    },
    onVerificationFailed: (message) => {
      setVerifyingStatus('failed');
      setErrorMessage(message);
    },
    onVerificationTimeout: (message) => {
      setVerifyingStatus('idle');
      setErrorMessage(message);
    },
  });

  const selectSchedule = (next: PayForMeSchedule) => {
    setSchedule(next);
    setErrorMessage(null);
    setShowOxygenSignIn(false);
    setSelectedMethod(
      next === 'full'
        ? (options.fullMethods[0] ?? '')
        : (options.installmentMethods[0] ?? '')
    );
  };

  const selectMethod = (next: PayForMeMethod) => {
    setSelectedMethod(next);
    setShowOxygenSignIn(false);
    setErrorMessage(null);
  };

  const copyText = async (label: string, value: string) => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 2500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  const claimOxygenOrder = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf(
        `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}/oxygen/claim`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ merchant_slug: data.merchant.slug }),
        }
      );
      const json = (await res.json().catch(() => null)) as {
        orderId?: string;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 401 || json?.code === 'AUTH_REQUIRED') {
        setShowOxygenSignIn(true);
        setIsSubmitting(false);
        return;
      }
      if (!res.ok || !json?.orderId) {
        throw new Error(json?.error || 'Could not start Oxygen financing.');
      }
      const prefix = basePath && basePath !== '/' ? basePath : '';
      window.location.assign(
        `${prefix}/checkout?oxygenOrderId=${encodeURIComponent(json.orderId)}`
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to start Oxygen.'
      );
      setIsSubmitting(false);
    }
  };

  const submitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      verifyingStatus === 'verifying' ||
      isSubmitting ||
      activeDva ||
      activeCrypto
    ) {
      return;
    }
    setErrorMessage(null);

    if (!selectedMethod) {
      setErrorMessage('Please select a payment option to continue.');
      return;
    }
    if (selectedMethod === 'oxygen') {
      await claimOxygenOrder();
      return;
    }
    if (!payerName.trim() || !payerEmail.trim() || !payerPhone.trim()) {
      setErrorMessage(
        'Please enter your name, email address, and phone number for your payment receipt.'
      );
      return;
    }

    setIsSubmitting(true);
    if (selectedMethod === 'credit_direct') {
      await openPayForMeCreditDirectPopup({
        token: data.token,
        merchantSlug: data.merchant.slug,
        payerEmail: payerEmail.trim(),
        payerPhone: payerPhone.trim(),
        payerName: payerName.trim(),
        items: data.items,
        onSuccess: () => {
          setIsSubmitting(false);
          setVerifyingStatus('verifying');
        },
        onClose: () => setIsSubmitting(false),
        onError: (msg) => {
          setErrorMessage(msg);
          setIsSubmitting(false);
        },
      });
      return;
    }

    try {
      const res = await fetch(
        `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}/initialize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchant_slug: data.merchant.slug,
            payer_name: payerName.trim(),
            payer_email: payerEmail.trim(),
            payer_phone: payerPhone.trim(),
            ...(selectedMethod === 'bank_transfer'
              ? { gateway: 'paystack', payment_type: 'dva' }
              : { gateway: selectedMethod }),
            ...(selectedMethod === 'juicyway'
              ? { crypto_currency: cryptoCurrency, crypto_chain: cryptoChain }
              : {}),
          }),
        }
      );
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        authorization_url?: string;
        checkout_url?: string;
        dva?: ActiveDvaState;
        crypto_payment?: Omit<ActiveCryptoState, 'reference'>;
        reference?: string;
      } | null;

      if (!res.ok) {
        throw new Error(json?.error || 'Could not initialize payment.');
      }
      if (json?.dva) {
        setActiveDva(json.dva);
        setIsSubmitting(false);
        return;
      }
      if (json?.crypto_payment?.address) {
        setActiveCrypto({
          ...json.crypto_payment,
          reference: json.reference ?? '',
        });
        setIsSubmitting(false);
        return;
      }
      const redirectUrl = json?.authorization_url || json?.checkout_url;
      if (redirectUrl) {
        window.location.assign(redirectUrl);
        return;
      }
      throw new Error('Payment provider did not return a checkout link.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Payment initialization failed'
      );
      setIsSubmitting(false);
    }
  };

  return {
    data,
    options,
    schedule,
    selectedMethod,
    payerName,
    setPayerName,
    payerEmail,
    setPayerEmail,
    payerPhone,
    setPayerPhone,
    cryptoCurrency,
    setCryptoCurrency,
    cryptoChain,
    setCryptoChain,
    activeDva,
    activeCrypto,
    showOxygenSignIn,
    setShowOxygenSignIn,
    isSubmitting,
    verifyingStatus,
    errorMessage,
    copiedField,
    selectSchedule,
    selectMethod,
    copyText,
    claimOxygenOrder,
    submitPayment,
  };
}
