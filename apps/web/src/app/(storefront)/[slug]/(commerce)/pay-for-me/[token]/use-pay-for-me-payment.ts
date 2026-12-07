'use client';

import { useState } from 'react';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import {
  runPayForMeCreditDirectSubmit,
  runPayForMeFullMethodSubmit,
} from './execute-pay-for-me-submit';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';
import {
  getInitialPayForMeSelection,
  type PayForMeMethod,
  type PayForMeSchedule,
  resolvePayForMeOptions,
} from './pay-for-me-options';
import {
  claimPayForMeOxygenRequest,
  fetchPayForMeStatus,
  usePayForMePolling,
} from './use-pay-for-me-polling';

export function usePayForMePayment({
  initialData,
  initialReference,
  initialMethod = null,
  basePath,
}: {
  initialData: PayForMeRequestPayload;
  initialReference: string | null;
  initialMethod?: 'credit_direct' | null;
  basePath: string;
}) {
  const [data, setData] = useState(initialData);
  const options = resolvePayForMeOptions(data);
  const initial = getInitialPayForMeSelection(
    initialData,
    options,
    initialMethod
  );
  const [schedule, setSchedule] = useState<PayForMeSchedule>(initial.schedule);
  const [selectedMethod, setSelectedMethod] = useState<PayForMeMethod | ''>(
    initial.method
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
  >(
    initialReference && !initialData.is_paid && !initialData.is_cancelled
      ? 'verifying'
      : 'idle'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [pollingPaused, setPollingPaused] = useState(false);
  const [pollCycle, setPollCycle] = useState(0);

  const applyRefreshedPayload = (next: PayForMeRequestPayload) => {
    setData(next);
    setActiveDva(next.virtual_account);
    if ('pending_crypto_payment' in next) {
      setActiveCrypto(next.pending_crypto_payment ?? null);
    }
    if (
      next.is_paid ||
      next.is_cancelled ||
      (next.is_expired &&
        next.payment_status !== 'bnpl_pending' &&
        !next.virtual_account &&
        !next.pending_crypto_payment &&
        !(initialReference && verifyingStatus === 'verifying'))
    ) {
      setVerifyingStatus('idle');
      setPollingPaused(false);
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
  };

  usePayForMePolling({
    data,
    initialReference,
    verifyingStatus,
    activeDva,
    activeCrypto,
    pollCycle,
    onRefresh: applyRefreshedPayload,
    onVerificationFailed: (message) => {
      setVerifyingStatus('failed');
      setErrorMessage(message);
    },
    onVerificationTimeout: (message) => {
      setVerifyingStatus('idle');
      setErrorMessage(message);
    },
    onPollingPaused: setPollingPaused,
    onDvaExpired: () => {
      setActiveDva(null);
      setPollingPaused(false);
    },
  });

  const refreshRequestState = async () => {
    const next = await fetchPayForMeStatus(
      data.token,
      data.merchant.slug
    ).catch(() => null);
    if (next) applyRefreshedPayload(next);
  };

  const resumeStatusCheck = () => {
    setPollingPaused(false);
    setPollCycle((prev) => prev + 1);
  };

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
      /* Clipboard unavailable. */
    }
  };

  const claimOxygenOrder = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const claim = await claimPayForMeOxygenRequest(
        data.token,
        data.merchant.slug
      );
      if (claim.authRequired) {
        setShowOxygenSignIn(true);
        setIsSubmitting(false);
        return;
      }
      const prefix = basePath && basePath !== '/' ? basePath : '';
      window.location.assign(
        `${prefix}/checkout?oxygenOrderId=${encodeURIComponent(claim.orderId)}`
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
    if (selectedMethod === 'oxygen') return void claimOxygenOrder();
    const trimmedName = payerName.trim();
    const trimmedEmail = payerEmail.trim();
    const trimmedPhone = payerPhone.trim();
    if (!trimmedName || !trimmedEmail || !trimmedPhone) {
      setErrorMessage(
        'Please enter your name, email address, and phone number for your payment receipt.'
      );
      return;
    }

    setIsSubmitting(true);
    const finishWithRefresh = (msg?: string) => {
      if (msg) setErrorMessage(msg);
      setIsSubmitting(false);
      void refreshRequestState();
    };
    if (selectedMethod === 'credit_direct') {
      await runPayForMeCreditDirectSubmit({
        data,
        payerName: trimmedName,
        payerEmail: trimmedEmail,
        payerPhone: trimmedPhone,
        onSuccess: () => {
          setVerifyingStatus('verifying');
          finishWithRefresh();
        },
        onClose: () => finishWithRefresh(),
        onError: (msg) => finishWithRefresh(msg),
      });
      return;
    }

    try {
      await runPayForMeFullMethodSubmit({
        data,
        selectedMethod,
        payerName: trimmedName,
        payerEmail: trimmedEmail,
        payerPhone: trimmedPhone,
        cryptoCurrency,
        cryptoChain,
        onDvaReady: (dva) => {
          setActiveDva(dva);
          setIsSubmitting(false);
        },
        onCryptoReady: (crypto) => {
          setActiveCrypto(crypto);
          setIsSubmitting(false);
        },
        onRedirect: (url) => window.location.assign(url),
      });
    } catch (error) {
      finishWithRefresh(
        error instanceof Error ? error.message : 'Payment initialization failed'
      );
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
    pollingPaused,
    selectSchedule,
    selectMethod,
    copyText,
    resumeStatusCheck,
    claimOxygenOrder,
    submitPayment,
  };
}
