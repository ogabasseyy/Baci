import { type MutableRefObject, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { openInAppBrowser } from '@/lib/open-in-app-browser';
import { trackCheckoutPaymentCompletedOnce } from '@/services/analytics';
import { BNPL_ORDER_CANCELLED_MESSAGE } from './bnpl-checkout.helpers';
import type { createBNPLCheckoutAppNavigation } from './bnpl-checkout-app-navigation';
import {
  type BNPLValidatedOrder,
  buildExternalBrowserCheckoutUrl,
  buildExternalBrowserCompletedTelemetry,
  buildExternalOrderStatusUrl,
  isEligibleExternalBrowserTrigger,
  resolveExternalOrderStatus,
} from './bnpl-external-browser-status';
import type {
  BNPLCheckoutStatus,
  BNPLSetCheckoutStatus,
} from './use-bnpl-checkout-controller';

const EXTERNAL_STATUS_TIMEOUT_MS = 15_000;
const STATUS_PENDING_NOTICE =
  'Payment is still pending confirmation. If you just completed checkout in your browser, wait a moment and tap Check Payment Status.';
const STATUS_CHECK_RETRY_NOTICE =
  'Unable to verify payment status right now. Tap Check Payment Status to try again.';

export interface BNPLExternalBrowserHandoffInput {
  apiBaseUrl: string;
  bnplUrl: string;
  clearCart: () => Promise<void>;
  clearPendingLoadTimeout: () => void;
  isMountedRef: MutableRefObject<boolean>;
  order: BNPLValidatedOrder;
  scheduleOrderSuccess: ReturnType<
    typeof createBNPLCheckoutAppNavigation
  >['scheduleOrderSuccess'];
  setCheckoutStatus: BNPLSetCheckoutStatus;
  setErrorMessage: (message: string | null) => void;
  statusRef: MutableRefObject<BNPLCheckoutStatus>;
}

/**
 * Manages the native external-browser fallback for Credit Direct when the
 * Android WebView TLS stack rejects the provider certificate. Always opens the
 * locally constructed trusted `bnplUrl` (never an arbitrary URL from postMessage)
 * and preserves the order-status/settlement return flow on foreground return.
 */
export function useBNPLExternalBrowserHandoff({
  apiBaseUrl,
  bnplUrl,
  clearCart,
  clearPendingLoadTimeout,
  isMountedRef,
  order,
  scheduleOrderSuccess,
  setCheckoutStatus,
  setErrorMessage,
  statusRef,
}: BNPLExternalBrowserHandoffInput) {
  const {
    amount,
    customerEmail,
    gateway,
    merchantSlug,
    orderId,
    orderTotal,
    trackingToken,
  } = order;

  const [isExternalBrowserActive, setIsExternalBrowserActive] = useState(false);
  const [isCheckingExternalStatus, setIsCheckingExternalStatus] =
    useState(false);
  const [externalBrowserNotice, setExternalBrowserNotice] = useState<
    string | null
  >(null);

  const externalBrowserActiveRef = useRef(false);
  const openingBrowserRef = useRef(false);
  const awaitingBrowserReturnRef = useRef(false);
  const isCheckingStatusRef = useRef(false);
  const statusCheckAbortRef = useRef<AbortController | null>(null);

  const setExternalBrowserActiveState = (active: boolean) => {
    externalBrowserActiveRef.current = active;
    setIsExternalBrowserActive(active);
  };
  const isCheckoutSucceeded = () => statusRef.current === 'success';

  useEffect(
    () => () => {
      statusCheckAbortRef.current?.abort();
      statusCheckAbortRef.current = null;
    },
    []
  );

  const handleCheckExternalBrowserStatus = async () => {
    if (!orderId || isCheckoutSucceeded() || isCheckingStatusRef.current) {
      return;
    }

    const statusUrl = buildExternalOrderStatusUrl({
      apiBaseUrl,
      customerEmail,
      merchantSlug,
      orderId,
      trackingToken,
    });
    if (!statusUrl) {
      setExternalBrowserNotice(
        'Complete checkout in your browser, then check your orders to confirm status.'
      );
      return;
    }

    isCheckingStatusRef.current = true;
    setIsCheckingExternalStatus(true);
    setExternalBrowserNotice(null);

    statusCheckAbortRef.current?.abort();
    const controller = new AbortController();
    statusCheckAbortRef.current = controller;
    const timeoutId = setTimeout(
      () => controller.abort(),
      EXTERNAL_STATUS_TIMEOUT_MS
    );

    try {
      const response = await fetch(statusUrl, { signal: controller.signal });
      if (!isMountedRef.current || isCheckoutSucceeded()) return;
      if (!response.ok) {
        setExternalBrowserNotice(STATUS_CHECK_RETRY_NOTICE);
        return;
      }

      const payload: unknown = await response.json();
      if (!isMountedRef.current || isCheckoutSucceeded()) return;

      const outcome = resolveExternalOrderStatus({
        amount,
        body: payload,
        orderId,
        orderTotal,
      });

      if (outcome.kind === 'cancelled') {
        setExternalBrowserActiveState(false);
        setCheckoutStatus('error');
        setErrorMessage(BNPL_ORDER_CANCELLED_MESSAGE);
        return;
      }

      if (outcome.kind === 'confirmed') {
        setCheckoutStatus('success');
        setExternalBrowserActiveState(false);

        // Telemetry and cart cleanup are best-effort once payment is confirmed:
        // a transient offline refresh failure in clearCart must never strand
        // the shopper on the redirecting screen without scheduleOrderSuccess.
        try {
          await trackCheckoutPaymentCompletedOnce(
            buildExternalBrowserCompletedTelemetry({
              ...order,
              orderId,
              resolvedValue: outcome.resolvedValue,
            })
          );
        } catch {
          // Best-effort attribution; continue to order confirmation.
        }
        if (!isMountedRef.current) return;
        try {
          await clearCart();
        } catch {
          // Best-effort cleanup; order confirmation still proceeds.
        }
        if (!isMountedRef.current) return;
        scheduleOrderSuccess({
          gateway,
          orderId,
          paymentConfirmed: true,
          trackingToken,
        });
        return;
      }

      setExternalBrowserNotice(STATUS_PENDING_NOTICE);
    } catch {
      if (isMountedRef.current && !isCheckoutSucceeded()) {
        setExternalBrowserNotice(STATUS_CHECK_RETRY_NOTICE);
      }
    } finally {
      clearTimeout(timeoutId);
      if (statusCheckAbortRef.current === controller) {
        statusCheckAbortRef.current = null;
      }
      isCheckingStatusRef.current = false;
      if (isMountedRef.current) setIsCheckingExternalStatus(false);
    }
  };

  const latestCheckStatusRef = useRef<() => Promise<void>>(
    handleCheckExternalBrowserStatus
  );
  latestCheckStatusRef.current = handleCheckExternalBrowserStatus;

  useEffect(() => {
    if (!isExternalBrowserActive) return;
    let currentState = AppState.currentState;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === currentState) return;
      currentState = nextState;
      if (nextState === 'active' && awaitingBrowserReturnRef.current) {
        awaitingBrowserReturnRef.current = false;
        void latestCheckStatusRef.current();
      }
    });
    return () => subscription.remove();
  }, [isExternalBrowserActive]);

  const handleOpenExternalBrowser = async (messageInput?: {
    gateway?: string;
    orderId?: string;
  }) => {
    if (
      isCheckoutSucceeded() ||
      openingBrowserRef.current ||
      !isEligibleExternalBrowserTrigger({
        bnplUrl,
        gateway,
        messageInput,
        orderId,
      })
    ) {
      return;
    }

    const wasActive = externalBrowserActiveRef.current;
    openingBrowserRef.current = true;
    clearPendingLoadTimeout();
    setErrorMessage(null);
    setExternalBrowserNotice(null);
    setExternalBrowserActiveState(true);
    setCheckoutStatus('ready');
    try {
      const result = await openInAppBrowser(
        buildExternalBrowserCheckoutUrl(bnplUrl)
      );
      if (!isMountedRef.current || isCheckoutSucceeded()) return;
      awaitingBrowserReturnRef.current = result?.type === 'opened';
      if (result?.type !== 'opened') {
        await handleCheckExternalBrowserStatus();
      }
    } catch {
      if (!isMountedRef.current || isCheckoutSucceeded()) return;
      awaitingBrowserReturnRef.current = false;
      if (wasActive) {
        setExternalBrowserNotice(
          'Unable to reopen your device browser. You can check your payment status or go back.'
        );
      } else {
        setExternalBrowserActiveState(false);
        setCheckoutStatus('error');
        setErrorMessage(
          'Unable to open your device browser. Please check your browser settings and try again.'
        );
      }
    } finally {
      openingBrowserRef.current = false;
    }
  };

  const resetExternalBrowserHandoff = () => {
    statusCheckAbortRef.current?.abort();
    statusCheckAbortRef.current = null;
    awaitingBrowserReturnRef.current = false;
    setExternalBrowserActiveState(false);
    setIsCheckingExternalStatus(false);
    setExternalBrowserNotice(null);
  };

  return {
    externalBrowserNotice,
    handleCheckExternalBrowserStatus,
    handleOpenExternalBrowser,
    isCheckingExternalStatus,
    isExternalBrowserActive,
    resetExternalBrowserHandoff,
  };
}
