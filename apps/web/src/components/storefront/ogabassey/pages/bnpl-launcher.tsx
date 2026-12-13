'use client';

import type { Route } from 'next';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePrivateSearchParamsState } from '@/hooks/use-private-search-params';
import { stashPrivateParamsForNavigation } from '@/lib/privacy/private-url-param-handoff';
import { ShieldCheck, AlertCircle } from 'lucide-react';
import { apiPost } from '@/lib/api-client';
import { loadCreditDirectScript } from '@/lib/credit-direct-script-loader';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { useCartSafe } from '@/hooks/cart';
import { useScopedCompletedCartClear } from '@/app/(storefront)/[slug]/(commerce)/checkout/success/use-scoped-completed-cart-clear';
import {
    getUnmaskedValue,
    type BnplOrder,
} from '@/lib/klump-utils';
import { buildLauncherScopedPath } from './checkout/build-launcher-scoped-path';
import { getKlumpTransactionId } from './checkout/klump-transaction-id';
import { readPendingOrderSnapshot } from './checkout/read-pending-order-snapshot';
import {
    clearCreditDirectPopupMarker,
    type CreditDirectPopupMarker,
    readCreditDirectPopupMarker,
} from './checkout/credit-direct-popup-return';
import { useCreditDirectVerification } from './checkout/hooks/use-credit-direct-verification';
import { useCreditDirectConfirmationRedirect } from './checkout/hooks/use-credit-direct-confirmation-redirect';
import { CreditDirectVerificationView } from './checkout/components/CreditDirectVerificationView';
import { captureKlumpCallbackSettlementIfPaid } from './checkout/klump-callback-settlement';
import { launchCreditDirectCheckout } from './checkout/bnpl-launch-credit-direct';
import { launchCredPalCheckout } from './checkout/bnpl-launch-credpal';
import { launchKlumpCheckout } from './checkout/bnpl-launch-klump';
import {
    clearPaymentLaunch,
    tryStartPaymentLaunch,
} from './checkout/bnpl-launch-keys';
import type { BnplLaunchOrderContext } from './checkout/bnpl-launch-context';
import styles from './checkout/components/payment-handoff.module.css';

export { KLUMP_REDIRECT_URL_KEY } from './checkout/bnpl-launch-klump';

interface KlumpRecordResponse {
    success?: boolean;
    error?: string;
}

type BnplGateway = 'credit_direct' | 'credpal' | 'klump';

interface BnplLaunchParams {
    orderId: string | null;
    gateway: BnplGateway | null;
    klumpCallback: boolean;
    klumpReference: string | null;
    klumpTransactionId: string | null;
    trackingToken: string | null;
    lookupEmail: string | null;
    lookupPhone: string | null;
    lookupCustomerName: string | null;
    merchantSlugParam: string | null;
    contextMerchantSlug: string | null;
    fallbackMerchantSlug: string;
    pendingOrderSnapshot: ReturnType<typeof readPendingOrderSnapshot>;
    paymentLaunchKeyRef: { current: string | null };
    providerOpenedLaunchKeyRef: { current: string | null };
    klumpSuccessRedirectRef: { current: boolean };
    router: ReturnType<typeof useRouter>;
    setStatus: (status: 'loading' | 'processing' | 'error') => void;
    setErrorMessage: (message: string | null) => void;
    setCreditDirectPopupMarker: (
        marker: CreditDirectPopupMarker | null
    ) => void;
}

// Hoisted to module scope: the throw-inside-try/catch statements and dynamic
// imports below would otherwise block React Compiler memoization of
// BnplLauncher (BuildHIR bailouts).
async function launchBnplPayment({
    orderId,
    gateway,
    klumpCallback,
    klumpReference,
    klumpTransactionId,
    trackingToken,
    lookupEmail,
    lookupPhone,
    lookupCustomerName,
    merchantSlugParam,
    contextMerchantSlug,
    fallbackMerchantSlug,
    pendingOrderSnapshot,
    paymentLaunchKeyRef,
    providerOpenedLaunchKeyRef,
    klumpSuccessRedirectRef,
    router,
    setStatus,
    setErrorMessage,
    setCreditDirectPopupMarker,
}: BnplLaunchParams) {
    try {
        if (!orderId || !gateway) {
            setStatus('error');
            setErrorMessage('Missing order ID or gateway information.');
            return;
        }

        setStatus('loading');
        setErrorMessage(null);

        if (gateway === 'klump' && klumpCallback) {
            if (!klumpReference || !trackingToken) {
                throw new Error('Missing Klump callback context.');
            }

            if (!klumpTransactionId) {
                throw new Error(
                    'Klump checkout returned without a transaction id.'
                );
            }

            if (
                !tryStartPaymentLaunch(
                    paymentLaunchKeyRef,
                    `klump-callback:${orderId}:${klumpReference}:${klumpTransactionId}:${trackingToken}`
                )
            ) {
                return;
            }

            const recordResponse = await apiPost<KlumpRecordResponse>(
                '/api/payments/klump/record',
                {
                    merchant_reference: klumpReference,
                    klump_transaction_id: klumpTransactionId,
                    tracking_token: trackingToken,
                }
            );

            if (!recordResponse?.success) {
                throw new Error(
                    recordResponse?.error ||
                        'Failed to record Klump transaction.'
                );
            }

            // Best-effort attribution detached from navigation: the record
            // call above already succeeded, and the helper never throws, so
            // a stalled settlement lookup must not delay the redirect —
            // the shopper proceeds while attribution lands independently.
            void captureKlumpCallbackSettlementIfPaid({
                orderId,
                klumpReference,
                trackingToken,
                merchantSlug:
                    merchantSlugParam ||
                    contextMerchantSlug ||
                    fallbackMerchantSlug,
            });

            const successQuery = new URLSearchParams({
                orderId,
                reference: klumpReference,
                type: 'klump',
            });
            successQuery.set('trackingToken', trackingToken);
            // The token goes to the next page off the URL (see the hand-off helper).
            router.push(
                stashPrivateParamsForNavigation(
                    `/order-success?${successQuery.toString()}`,
                    merchantSlugParam ||
                        contextMerchantSlug ||
                        fallbackMerchantSlug
                ) as Route
            );
            return;
        }

        const slug =
            merchantSlugParam ||
            contextMerchantSlug ||
            fallbackMerchantSlug;
        const query = new URLSearchParams({ merchant_slug: slug });
        if (trackingToken) {
            query.set('token', trackingToken);
        }
        if (lookupEmail) {
            query.set('email', lookupEmail);
        }

        if (process.env.NODE_ENV === 'development') {
            console.log(
                `[BnplLauncher] Fetching order ${orderId} for merchant ${slug}`
            );
        }
        const url = `/api/storefront/orders/${orderId}?${query.toString()}`;
        const res = await fetch(url);

        if (!res.ok) {
            const errorText = await res.text();
            console.error(
                `[BnplLauncher] Fetch failed: ${res.status} ${errorText}`
            );
            throw new Error(
                `Failed to fetch order details (Status: ${res.status})`
            );
        }

        const order = (await res.json()) as BnplOrder;
        if (!order.items || order.items.length === 0) {
            throw new Error('Order has no items.');
        }

        const checkoutCustomerEmail = getUnmaskedValue(
            pendingOrderSnapshot?.customerEmail,
            lookupEmail,
            order.customer_email
        );
        const checkoutCustomerPhone = getUnmaskedValue(
            pendingOrderSnapshot?.customerPhone,
            lookupPhone,
            order.customer_phone
        );
        const checkoutCustomerName =
            lookupCustomerName || order.customer_name || '';

        setStatus('processing');

        if (gateway === 'credit_direct') {
            await launchCreditDirectCheckout({
                order,
                slug,
                trackingToken,
                lookupEmail,
                checkoutCustomerEmail,
                checkoutCustomerPhone,
                checkoutCustomerName,
                klumpReference,
                paymentLaunchKeyRef,
                providerOpenedLaunchKeyRef,
                klumpSuccessRedirectRef,
                router,
                setStatus,
                setErrorMessage,
                setCreditDirectPopupMarker,
            } satisfies BnplLaunchOrderContext);
            return;
        }

        if (gateway === 'credpal') {
            await launchCredPalCheckout({
                order,
                slug,
                trackingToken,
                lookupEmail,
                checkoutCustomerEmail,
                checkoutCustomerPhone,
                checkoutCustomerName,
                klumpReference,
                paymentLaunchKeyRef,
                providerOpenedLaunchKeyRef,
                klumpSuccessRedirectRef,
                router,
                setStatus,
                setErrorMessage,
                setCreditDirectPopupMarker,
            } satisfies BnplLaunchOrderContext);
            return;
        }

        if (gateway === 'klump') {
            await launchKlumpCheckout({
                order,
                slug,
                trackingToken,
                lookupEmail,
                checkoutCustomerEmail,
                checkoutCustomerPhone,
                checkoutCustomerName,
                klumpReference,
                paymentLaunchKeyRef,
                providerOpenedLaunchKeyRef,
                klumpSuccessRedirectRef,
                router,
                setStatus,
                setErrorMessage,
                setCreditDirectPopupMarker,
            } satisfies BnplLaunchOrderContext);
            return;
        }

        throw new Error('Unsupported gateway for this launcher.');
    } catch (error) {
        console.error('BNPL Launch Error:', error);
        setStatus('error');
        setErrorMessage(
            error instanceof Error ? error.message : 'Failed to launch payment.'
        );
    }
}

interface BnplLauncherProps {
    merchantSlug?: string;
}

export function BnplLauncher({ merchantSlug = 'ogabassey' }: BnplLauncherProps) {
    const router = useRouter();
    // `isReady` is false while hydrating a reloaded page, before the stashed
    // order token / email / phone are readable. Launching then would start the
    // payment once with those values missing and again once they are present.
    const { searchParams, isReady } = usePrivateSearchParamsState();
    const merchantContext = useMerchantSafe();
    const cartContext = useCartSafe();

    const orderId = searchParams.get('orderId');
    const gateway = searchParams.get('gateway') as BnplGateway | null;
    const creditDirectCompletionReference =
        searchParams.get('creditDirectCompletion')?.trim() || null;
    const klumpReference = searchParams.get('reference')?.trim() || null;
    const clearCart = useScopedCompletedCartClear({
        orderKeys: [orderId, creditDirectCompletionReference, klumpReference],
        clearCart: () => cartContext?.clearCart(),
        removeFromCart: cartContext?.removeFromCart,
        sharedCartEnabled: cartContext?.sharedCartEnabled,
        refreshSharedCart: cartContext?.refreshSharedCart,
    });
    const klumpCallback = searchParams.get('klump_callback') === '1';
    const klumpTransactionId = getKlumpTransactionId(searchParams);
    const trackingTokenParam =
        searchParams.get('trackingToken') ||
        searchParams.get('tracking_token') ||
        searchParams.get('token');
    const pendingOrderSnapshot = readPendingOrderSnapshot(orderId);
    const trackingToken = trackingTokenParam || pendingOrderSnapshot?.trackingToken || null;
    const lookupEmail =
        searchParams.get('email')?.trim() ||
        pendingOrderSnapshot?.customerEmail ||
        null;
    const lookupPhone =
        searchParams.get('customerPhone')?.trim() ||
        searchParams.get('phone')?.trim() ||
        pendingOrderSnapshot?.customerPhone ||
        null;
    const lookupCustomerName =
        searchParams.get('customerName')?.trim() ||
        searchParams.get('name')?.trim() ||
        null;
    const merchantSlugParam =
        searchParams.get('merchant_slug') || searchParams.get('slug');

    const [status, setStatus] = useState<'loading' | 'processing' | 'error'>(
        'loading'
    );
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const paymentLaunchKeyRef = useRef<string | null>(null);
    const providerOpenedLaunchKeyRef = useRef<string | null>(null);
    const lastLaunchRequestKeyRef = useRef<string | null>(null);
    const klumpSuccessRedirectRef = useRef(false);
    const [creditDirectPopupMarker, setCreditDirectPopupMarker] =
        useState<CreditDirectPopupMarker | null>(null);

    const adoptCreditDirectPopupMarker = (marker: CreditDirectPopupMarker) => {
        setCreditDirectPopupMarker((current) =>
            current && current.transactionId === marker.transactionId
                ? current
                : marker
        );
    };

    const launchRequestKey = JSON.stringify([
        orderId,
        gateway,
        creditDirectCompletionReference,
        klumpCallback,
        klumpReference,
        klumpTransactionId,
        trackingToken,
        lookupEmail,
        lookupPhone,
        lookupCustomerName,
        merchantSlugParam,
        merchantContext?.merchant?.slug ?? null,
        merchantSlug,
    ]);

    // The Credit Direct popup can replace this document (mobile WebView) or
    // restore it from the back/forward cache. Both paths must resume as a
    // status verification instead of relaunching the SDK.
    useEffect(() => {
        if (gateway !== 'credit_direct' || klumpCallback) {
            return;
        }

        const handlePageShow = (event: PageTransitionEvent) => {
            if (!event.persisted) {
                return;
            }
            clearPaymentLaunch(paymentLaunchKeyRef);
            const marker = creditDirectCompletionReference
                ? {
                      source: 'sdk_success' as const,
                      transactionId: creditDirectCompletionReference,
                      storedAt: '',
                  }
                : readCreditDirectPopupMarker(orderId);
            if (marker) {
                adoptCreditDirectPopupMarker(marker);
            }
        };

        window.addEventListener('pageshow', handlePageShow);
        return () => window.removeEventListener('pageshow', handlePageShow);
    }, [creditDirectCompletionReference, gateway, klumpCallback, orderId]);

    useEffect(() => {
        if (!isReady) {
            return;
        }
        // An error is terminal only for the launch request that produced it.
        // This prevents a same-request re-run from adopting a marker written
        // immediately before onError, while a new URL or explicit retry gets
        // a new request key and can launch without requiring a page reload.
        if (
            status === 'error' &&
            lastLaunchRequestKeyRef.current === launchRequestKey
        ) {
            return;
        }
        lastLaunchRequestKeyRef.current = launchRequestKey;
        if (gateway === 'credit_direct' && !klumpCallback) {
            if (creditDirectPopupMarker) {
                return;
            }
            const marker = creditDirectCompletionReference
                ? {
                      source: 'sdk_success' as const,
                      transactionId: creditDirectCompletionReference,
                      storedAt: '',
                  }
                : readCreditDirectPopupMarker(orderId);
            if (marker) {
                adoptCreditDirectPopupMarker(marker);
                return;
            }
        }

        void launchBnplPayment({
            orderId,
            gateway,
            klumpCallback,
            klumpReference,
            klumpTransactionId,
            trackingToken,
            lookupEmail,
            lookupPhone,
            lookupCustomerName,
            merchantSlugParam,
            contextMerchantSlug: merchantContext?.merchant?.slug ?? null,
            fallbackMerchantSlug: merchantSlug,
            pendingOrderSnapshot,
            paymentLaunchKeyRef,
            providerOpenedLaunchKeyRef,
            klumpSuccessRedirectRef,
            router,
            setStatus,
            setErrorMessage,
            setCreditDirectPopupMarker,
        });
    }, [
        orderId,
        gateway,
        merchantContext?.merchant?.slug,
        merchantSlug,
        merchantSlugParam,
        lookupEmail,
        lookupCustomerName,
        lookupPhone,
        klumpCallback,
        klumpReference,
        klumpTransactionId,
        router,
        trackingToken,
        creditDirectPopupMarker,
        creditDirectCompletionReference,
        launchRequestKey,
        isReady,
    ]);

    const creditDirectVerification = useCreditDirectVerification({
        active: Boolean(
            creditDirectPopupMarker &&
                orderId &&
                gateway === 'credit_direct' &&
                !klumpCallback
        ),
        orderId,
        merchantSlug:
            merchantSlugParam ||
            merchantContext?.merchant?.slug ||
            merchantSlug,
        trackingToken,
        lookupEmail,
    });

    useCreditDirectConfirmationRedirect({
        phase: creditDirectVerification.phase,
        marker: creditDirectPopupMarker,
        orderId,
        trackingToken,
        lookupEmail,
        confirmedTotal: creditDirectVerification.confirmedOrder?.total,
        confirmedCurrency: creditDirectVerification.confirmedOrder?.currency,
        orderSuccessBasePath: buildLauncherScopedPath('/order-success'),
        merchantSlug:
            merchantSlugParam ||
            merchantContext?.merchant?.slug ||
            merchantSlug,
        clearCart,
        router,
    });

    const retryCreditDirectPayment = () => {
        clearCreditDirectPopupMarker(orderId);
        clearPaymentLaunch(paymentLaunchKeyRef);
        setErrorMessage(null);
        setStatus('loading');
        setCreditDirectPopupMarker(null);
    };

    const shouldLoadKlumpScript = gateway === 'klump' && !klumpCallback;
    useEffect(() => {
        if (
            gateway === 'credit_direct' &&
            !klumpCallback &&
            !creditDirectPopupMarker
        ) {
            void loadCreditDirectScript().catch(() => {
                // Preload is best-effort; openCreditDirectCheckout handles retry and error reporting.
            });
        }
    }, [gateway, klumpCallback, creditDirectPopupMarker]);

    const verificationPhase = creditDirectVerification.phase;
    if (
        creditDirectPopupMarker &&
        (verificationPhase === 'polling' ||
            verificationPhase === 'timeout' ||
            verificationPhase === 'cancelled')
    ) {
        return (
            <CreditDirectVerificationView
                phase={verificationPhase}
                onKeepWaiting={creditDirectVerification.restart}
                onRetryPayment={
                    creditDirectPopupMarker.source === 'sdk_success'
                        ? undefined
                        : retryCreditDirectPayment
                }
                onReturnHome={() =>
                    router.push((buildLauncherScopedPath('') || '/') as Route)
                }
            />
        );
    }

    if (status === 'error') {
        return (
            <div className={styles.screen}>
                {shouldLoadKlumpScript && (
                    <div id="klump__checkout" className="hidden" aria-hidden="true" data-ph-block />
                )}
                <div className={styles.panel}>
                    <div className="size-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                        <AlertCircle aria-hidden="true" className="size-8 text-red-600" />
                    </div>
                    <h1 className={styles.title}>
                        Something went wrong
                    </h1>
                    <p className={styles.description} role="alert">{errorMessage}</p>
                    <button type="button"
                        onClick={() => {
                            // A cancelled/errored SDK attempt may have left a
                            // popup marker behind; clear it so the reload
                            // relaunches checkout instead of entering the
                            // verification flow.
                            clearCreditDirectPopupMarker(orderId);
                            window.location.reload();
                        }}
                        className={styles.primary}
                    >
                        Try Again
                    </button>
                    <button type="button"
                        onClick={() => router.push('/')}
                        className={styles.secondary}
                    >
                        Return to Home
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.screen}>
            {shouldLoadKlumpScript && (
                <div id="klump__checkout" className="hidden" aria-hidden="true" data-ph-block />
            )}
            <div className={styles.panel} role="status">
                <div aria-hidden="true" className={styles.progressIcon}>
                    <div className="absolute inset-0 border-4 border-gray-100 rounded-full"></div>
                    <div className="absolute inset-0 border-4 border-store-primary rounded-full border-t-transparent motion-safe:animate-spin"></div>
                    <ShieldCheck className="absolute inset-0 m-auto text-store-primary size-8" />
                </div>
                <h1 className={styles.title}>
                    Secure Checkout
                </h1>
                <p className={styles.muted}>Launching payment gateway…</p>
                <p className={styles.note}>
                    Please do not close this window.
                </p>
            </div>
        </div>
    );
}
