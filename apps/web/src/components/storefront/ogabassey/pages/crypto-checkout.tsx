'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePrivateSearchParamsState } from '@/hooks/use-private-search-params';
import { asRoute } from '@/lib/routes';
import { stashPrivateParamsForNavigation } from '@/lib/privacy/private-url-param-handoff';
import {
  ShieldCheck,
  AlertCircle,
  Copy,
  Check,
  Clock,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { useMerchant } from '@/hooks/use-merchant-client';
import styles from './checkout/components/payment-handoff.module.css';

import { CHAIN_LABELS } from './crypto-chain-labels';
import { writeTextToClipboard } from './write-text-to-clipboard';
import {
  type CryptoPaymentData,
  type CryptoStatus,
  initializeCryptoPayment,
} from './crypto-checkout-init';

export function CryptoCheckoutPage() {
  const router = useRouter();
  const { searchParams, isReady } = usePrivateSearchParamsState();
  const { merchant, loading } = useMerchant();

  const orderId = searchParams.get('orderId');
  const amount = searchParams.get('amount');
  const customerEmail = searchParams.get('customer_email') || '';
  const customerName = searchParams.get('customer_name') || '';
  const customerPhone = searchParams.get('customer_phone') || '';
  const cryptoChain = searchParams.get('crypto_chain') || 'TRX';
  const cryptoCurrency = searchParams.get('crypto_currency') || 'USDT';
  const merchantSlugParam = searchParams.get('merchant_slug');
  const trackingToken =
    searchParams.get('trackingToken') ||
    searchParams.get('tracking_token') ||
    searchParams.get('token');

  const [status, setStatus] = useState<CryptoStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cryptoData, setCryptoData] = useState<CryptoPaymentData | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  // Bumped by "Try Again" so the initialization re-runs in place (a reload
  // would lose customer details held only in page memory).
  const [attempt, setAttempt] = useState(0);

  const pollingRef = useRef<{
    intervalId: ReturnType<typeof setInterval> | null;
    attempts: number;
  }>({ intervalId: null, attempts: 0 });

  const copyToClipboard = async (text: string) => {
    await writeTextToClipboard(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 2000);
  };

  // Initialize payment on mount; the missing-params error is derived during
  // render instead of being set synchronously from this effect.
  useEffect(() => {
    if (loading || !isReady) return;
    if (!orderId || !amount) return;

    let current = true;
    initializeCryptoPayment(
      {
        merchantId: merchant?.id,
        orderId,
        amount,
        customerEmail,
        customerName,
        customerPhone,
        cryptoChain,
        cryptoCurrency,
        trackingToken,
      },
      { setStatus, setErrorMessage, setCryptoData },
      () => current
    );
    return () => {
      current = false;
    };
  }, [
    orderId,
    amount,
    customerEmail,
    customerName,
    customerPhone,
    cryptoChain,
    cryptoCurrency,
    merchant?.id,
    merchant?.slug,
    merchantSlugParam,
    trackingToken,
    loading,
    isReady,
    attempt,
  ]);

  const verifyCryptoPayment = async () => {
    const verificationId = cryptoData?.paymentId;
    if (!verificationId) {
      setStatus('failed');
      return;
    }

    setStatus('verifying');
    pollingRef.current.attempts = 0;

    const checkStatus = async (): Promise<'confirmed' | 'failed' | 'pending'> => {
      try {
        const response = await fetch(
          `/api/payments/status?gateway=juicyway&payment_id=${verificationId}`
        );
        if (!response.ok) return 'pending';
        const data = await response.json();
        if (data.status === 'confirmed' || data.status === 'captured') {
          return 'confirmed';
        }
        if (data.status === 'failed' || data.status === 'expired') {
          return 'failed';
        }
        return 'pending';
      } catch {
        return 'pending';
      }
    };

    const redirectToSuccess = () => {
      const slug = merchantSlugParam || merchant?.slug || 'ogabassey';
      const successQuery = new URLSearchParams({
        type: 'crypto',
        orderId: cryptoData?.orderId || '',
        reference: cryptoData?.reference || '',
      });
      if (cryptoData?.trackingToken) {
        successQuery.set('trackingToken', cryptoData.trackingToken);
      }
      router.push(
        asRoute(
          stashPrivateParamsForNavigation(
            `/${slug}/order-success?${successQuery.toString()}`,
            slug
          )
        )
      );
    };

    // Poll every 10 seconds, max 30 attempts (5 minutes)
    const MAX_POLL = 30;
    pollingRef.current.intervalId = setInterval(async () => {
      pollingRef.current.attempts++;
      const result = await checkStatus();

      if (result === 'confirmed') {
        if (pollingRef.current.intervalId) {
          clearInterval(pollingRef.current.intervalId);
        }
        setStatus('confirmed');
        // Post message for mobile WebView to detect
        window.parent?.postMessage(
          JSON.stringify({ type: 'crypto_success', orderId: cryptoData?.orderId }),
          window.location.origin
        );
        // Redirect after short delay
        setTimeout(() => {
          redirectToSuccess();
        }, 1500);
      } else if (
        result === 'failed' ||
        pollingRef.current.attempts >= MAX_POLL
      ) {
        if (pollingRef.current.intervalId) {
          clearInterval(pollingRef.current.intervalId);
        }
        setStatus(result === 'failed' ? 'failed' : 'ready');
      }
    }, 10000);

    // Also check immediately
    const immediateResult = await checkStatus();
    if (immediateResult === 'confirmed') {
      if (pollingRef.current.intervalId) {
        clearInterval(pollingRef.current.intervalId);
      }
      setStatus('confirmed');
      window.parent?.postMessage(
        JSON.stringify({ type: 'crypto_success', orderId: cryptoData?.orderId }),
        window.location.origin
      );
      setTimeout(() => {
        redirectToSuccess();
      }, 1500);
    }
  };

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current.intervalId) {
        clearInterval(pollingRef.current.intervalId);
      }
    };
  }, []);

  const missingOrderParams = !loading && isReady && (!orderId || !amount);

  if (status === 'error' || missingOrderParams) {
    return (
      <div className={styles.screen}>
        <div className={styles.panel}>
          <div className="size-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle aria-hidden="true" className="size-8 text-red-600" />
          </div>
          <h1 className={styles.title}>
            Payment Initialization Failed
          </h1>
          <p className={styles.description} role="alert">
            {missingOrderParams ? 'Missing order ID or amount.' : errorMessage}
          </p>
          <button
            type="button"
            onClick={() => setAttempt((count) => count + 1)}
            className={styles.primary}
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (status === 'loading' || !cryptoData) {
    return (
      <div className={styles.screen}>
        <div className={styles.panel} role="status">
          <div aria-hidden="true" className={styles.progressIcon}>
            <div className="absolute inset-0 border-4 border-gray-100 rounded-full" />
            <div className="absolute inset-0 border-4 border-store-primary rounded-full border-t-transparent motion-safe:animate-spin" />
            <ShieldCheck className="absolute inset-0 m-auto text-emerald-500 size-8" />
          </div>
          <h1 className={styles.title}>
            Preparing Crypto Payment
          </h1>
          <p className={styles.muted}>
            Generating wallet address…
          </p>
          <p className={styles.note}>
            Please do not close this window.
          </p>
        </div>
      </div>
    );
  }

  const chainLabel = CHAIN_LABELS[cryptoData.chain] || cryptoData.chain;

  return (
    <div className={styles.screen}>
      <div className={styles.cryptoPanel}>
        {/* Header */}
        <div className={styles.cryptoHeader}>
          <div className="size-8 bg-white/20 rounded-lg flex items-center justify-center">
            <ShieldCheck aria-hidden="true" size={16} />
          </div>
          <h1 className={styles.title}>Pay with Crypto</h1>
        </div>

        <div className="p-5 space-y-4">
          {/* QR & Amount */}
          <div className="flex flex-wrap gap-4 items-center">
            <div className="bg-white p-2 rounded-xl shadow-sm border border-gray-200">
              <img
                src={
                  cryptoData.qrcode ||
                  `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${cryptoData.address}&margin=10`
                }
                data-ph-block
                alt="Scan to pay"
                className="size-24"
                loading="lazy"
              />
            </div>
            <div className="min-w-28 flex-1 space-y-2">
              <div>
                <p className={styles.label}>
                  Send Exactly
                </p>
                <p className="text-2xl font-bold leading-tight wrap-anywhere">
                  {cryptoData.amount.toLocaleString()}{' '}
                  <span>{cryptoData.currency}</span>
                </p>
              </div>
              <div className={styles.network}>
                <p className="text-sm font-semibold">
                  Network: {chainLabel}
                </p>
              </div>
            </div>
          </div>

          {/* Wallet Address */}
          <div className="space-y-1.5">
            <span className={styles.label}>
              Recipient Address
            </span>
            <div className={styles.address}>
              <code>{cryptoData.address}</code>
              <button
                type="button"
                onClick={() => copyToClipboard(cryptoData.address)}
                className={styles.copy}
                title={
                  copiedText === cryptoData.address ? 'Copied!' : 'Copy Address'
                }
                aria-label="Copy address"
              >
                {copiedText === cryptoData.address ? (
                  <Check aria-hidden="true" size={16} />
                ) : (
                  <Copy aria-hidden="true" size={16} />
                )}
              </button>
              <span className="sr-only" role="status">
                {copiedText === cryptoData.address ? 'Address copied' : ''}
              </span>
            </div>
          </div>

          {/* Warning */}
          <div className={styles.notice} data-tone="warning">
            <div className="flex items-start gap-2">
              <AlertTriangle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
              <p className="text-sm leading-relaxed">
                <strong className="font-bold">Warning:</strong> Only send{' '}
                <span className="font-bold">{cryptoData.currency}</span> on the{' '}
                <span className="font-bold">{chainLabel}</span> network. Using the
                wrong network will result in permanent loss.
              </p>
            </div>
          </div>

          {/* Confirmation Time */}
          {cryptoData.confirmation_time && (
            <div className={styles.confirmation}>
              <div className="size-10 bg-emerald-100 rounded-full flex items-center justify-center shrink-0">
                <Clock size={20} className="text-emerald-600" />
              </div>
              <div>
                <p className="text-sm font-medium">
                  Expected confirmation
                </p>
                <p className={styles.muted}>
                  {cryptoData.confirmation_time}
                </p>
              </div>
            </div>
          )}

          {/* Reference */}
          <div className={styles.reference}>
            Reference: {cryptoData.reference}
          </div>

          {/* Verification Status */}
          {status === 'verifying' && (
            <div className={styles.notice} role="status">
              <div className="flex items-center justify-center gap-2 mb-2">
                <Loader2 aria-hidden="true" size={18} className="motion-safe:animate-spin" />
                <span className="text-sm font-medium">
                  Checking payment status…
                </span>
              </div>
              <p className="text-xs">
                This may take a few minutes. Do not close this window.
              </p>
            </div>
          )}

          {status === 'confirmed' && (
            <div className={styles.notice} data-tone="success" role="status">
              <p className="text-sm font-medium">
                Payment confirmed! Redirecting…
              </p>
            </div>
          )}

          {status === 'failed' && (
            <div className={styles.notice} data-tone="error" role="alert">
              <p className="text-sm font-medium">
                Payment verification failed. Please contact support.
              </p>
            </div>
          )}

          {/* Verify Button */}
          <button
            type="button"
            onClick={verifyCryptoPayment}
            disabled={status === 'verifying' || status === 'confirmed'}
            className={styles.primary}
          >
            {status === 'verifying' ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 aria-hidden="true" size={18} className="motion-safe:animate-spin" />
                Verifying Payment…
              </span>
            ) : (
              "I've Sent the Payment"
            )}
          </button>

          <p className={styles.reference}>
            Click the button above after sending. We'll verify the payment on
            the blockchain.
          </p>
        </div>
      </div>
    </div>
  );
}
