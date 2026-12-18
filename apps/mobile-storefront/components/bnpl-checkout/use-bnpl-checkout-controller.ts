import { useRef, useState } from 'react';
import type { WebView } from 'react-native-webview';
import { clearCartForCompletedOrder } from '@/lib/scoped-order-cart-cleanup';
import { useCartStore } from '@/stores/cart-store';
import {
  buildBNPLCheckoutUrl,
  getBNPLGatewayName,
  parseBNPLParams,
} from './bnpl-checkout.helpers';
import { shouldHandleBNPLNavigationMessage } from './bnpl-checkout-controller-actions';
import {
  type BNPLWebViewMessageEvent,
  createBNPLWebViewMessageHandler,
} from './bnpl-checkout-message-handler';
import { createBNPLNavigationHandlers } from './bnpl-checkout-navigation-handlers';
import { createBNPLProviderBridgeHandlers } from './bnpl-checkout-provider-bridge';
import { useBNPLControllerLifecycle } from './bnpl-checkout-timers';
import { createBNPLWebViewErrorHandlers } from './bnpl-checkout-webview-error-handlers';
import {
  type BNPLValidatedOrder,
  canOfferExternalBrowserFallback,
} from './bnpl-external-browser-status';
import { createBNPLLoadHandlers } from './bnpl-load-handlers';
import { createBNPLOpenWindowHandler } from './bnpl-open-window-handler';
import { useBNPLExternalBrowserHandoff } from './use-bnpl-external-browser-handoff';
import { useBNPLFailureRecorder } from './use-bnpl-failure-recorder';
import { useIsMountedRef } from './use-is-mounted-ref';

type BNPLCheckoutParams = Parameters<typeof parseBNPLParams>[0];
export type BNPLCheckoutStatus = 'loading' | 'ready' | 'success' | 'error';
export type BNPLSetCheckoutStatus = (
  nextStatus:
    | BNPLCheckoutStatus
    | ((currentStatus: BNPLCheckoutStatus) => BNPLCheckoutStatus)
) => void;
export type BNPLRecordCheckoutFailure = (
  reason: 'bnpl_provider_error' | 'bnpl_load_error',
  reference?: string
) => void;
type BNPLCheckoutControllerInput = {
  apiBaseUrl: string;
  merchantDomain?: string;
  params: BNPLCheckoutParams;
};
export function useBNPLCheckoutController({
  apiBaseUrl,
  merchantDomain,
  params,
}: BNPLCheckoutControllerInput) {
  const webViewRef = useRef<WebView>(null);
  const clearCart = useCartStore((state) => state.clearCart);
  const validatedParams = parseBNPLParams(params);
  const order: BNPLValidatedOrder = validatedParams.data || {};
  const { amount, gateway, merchantSlug, orderId, orderTotal } = order;
  const bnplUrl = buildBNPLCheckoutUrl({
    apiBaseUrl,
    params: validatedParams,
  });
  const [status, setStatusState] = useState<BNPLCheckoutStatus>('loading');
  const [currentUrl, setCurrentUrl] = useState(bnplUrl);
  const [prevBnplUrl, setPrevBnplUrl] = useState(bnplUrl);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasReturnedToAppRef = useRef(false);
  // Attempt-scoped failure recorder (single payment_failed per attempt;
  // reset only by Retry): the focused hook below owns the guard.
  const { recordCheckoutFailure, resetCheckoutFailure } =
    useBNPLFailureRecorder({ orderId, gateway, orderTotal });
  const statusRef = useRef<BNPLCheckoutStatus>('loading');
  const isMountedRef = useIsMountedRef();
  // The start is recorded only once the launcher confirms the provider
  // flow opened: initialization failures before that point (order lookup,
  // SDK load, popup creation) must not count as a start. A ref (not state)
  // so duplicate opened signals cannot double-emit.
  const paymentStartRecordedRef = useRef(false);
  if (bnplUrl !== prevBnplUrl) {
    setPrevBnplUrl(bnplUrl);
    if (bnplUrl) {
      setCurrentUrl(bnplUrl);
    }
  }
  const setCheckoutStatus: BNPLSetCheckoutStatus = (nextStatus) => {
    const resolvedStatus =
      typeof nextStatus === 'function'
        ? nextStatus(statusRef.current)
        : nextStatus;
    statusRef.current = resolvedStatus;
    setStatusState(resolvedStatus);
  };
  const {
    clearPendingLoadTimeout,
    documentUrlRef,
    getAppNavigation,
    scheduleLoadTimeout,
    scheduleOrderSuccess,
    trackDocumentUrl,
  } = useBNPLControllerLifecycle({
    bnplUrl,
    setCheckoutStatus,
    setErrorMessage,
    statusRef,
  });
  const returnToAppFromProviderExit = () => {
    if (hasReturnedToAppRef.current || statusRef.current === 'success') {
      return;
    }
    hasReturnedToAppRef.current = true;
    clearPendingLoadTimeout();
    setErrorMessage(null);
    setCheckoutStatus('ready');
    getAppNavigation().returnToApp();
  };

  const clearCompletedCart = () =>
    clearCartForCompletedOrder({
      orderId,
      clearCart,
      removeItem: (itemId) => useCartStore.getState().removeItem?.(itemId),
    });

  const { handleNavigationChange, handleNavigationUrl } =
    createBNPLNavigationHandlers({
      amount,
      apiBaseUrl,
      clearCart: clearCompletedCart,
      clearPendingLoadTimeout,
      customerEmail: order.customerEmail,
      customerPhone: order.customerPhone,
      gateway,
      isMountedRef,
      merchantDomain,
      merchantSlug,
      orderId,
      orderTotal,
      recordCheckoutFailure,
      returnToAppFromProviderExit,
      scheduleOrderSuccess,
      setCheckoutStatus,
      setErrorMessage,
      shipping: order.shipping,
      statusRef,
      subtotal: order.subtotal,
      tax: order.tax,
      trackDocumentUrl,
      trackingToken: order.trackingToken,
    });

  const handleClose = () =>
    getAppNavigation().showCancelAlert(returnToAppFromProviderExit);

  const { handleProviderErrorMessage, handleProviderOpenedMessage } =
    createBNPLProviderBridgeHandlers({
      amount,
      clearPendingLoadTimeout,
      gateway,
      orderId,
      orderTotal,
      paymentStartRecordedRef,
      recordCheckoutFailure,
      setCheckoutStatus,
      setErrorMessage,
      statusRef,
    });

  const externalHandoff = useBNPLExternalBrowserHandoff({
    apiBaseUrl,
    bnplUrl,
    clearCart: clearCompletedCart,
    clearPendingLoadTimeout,
    isMountedRef,
    order,
    paymentStartRecordedRef,
    scheduleOrderSuccess,
    setCheckoutStatus,
    setErrorMessage,
    statusRef,
  });

  const handleWebViewMessage = (event: BNPLWebViewMessageEvent) =>
    createBNPLWebViewMessageHandler({
      onCloseMessage: returnToAppFromProviderExit,
      onOpenExternalBrowserMessage: externalHandoff.handleOpenExternalBrowser,
      onProviderErrorMessage: handleProviderErrorMessage,
      onProviderOpenedMessage: handleProviderOpenedMessage,
      onNavigationMessage: (url) => {
        if (
          shouldHandleBNPLNavigationMessage({
            apiBaseUrl,
            merchantDomain,
            merchantSlug,
            url,
          })
        ) {
          handleNavigationUrl(url);
        }
      },
    })(event);

  const handleRetry = () => {
    clearPendingLoadTimeout();
    resetCheckoutFailure();
    externalHandoff.resetExternalBrowserHandoff();
    // A new attempt must emit its own payment_started: without this reset
    // a retried provider flow that opens and fails again produces an
    // unmatched payment_failed and corrupts retry funnel measurements.
    paymentStartRecordedRef.current = false;
    setCheckoutStatus('loading');
    setErrorMessage(null);
    setCurrentUrl(bnplUrl);
    if (bnplUrl && currentUrl === bnplUrl) {
      webViewRef.current?.reload();
    }
  };

  const { handleLoadEnd, handleLoadStart } = createBNPLLoadHandlers({
    clearPendingLoadTimeout,
    scheduleLoadTimeout,
    setCheckoutStatus,
    setErrorMessage,
    statusRef,
  });

  const handleOpenWindow = createBNPLOpenWindowHandler({
    apiBaseUrl,
    merchantDomain,
    merchantSlug,
    clearPendingLoadTimeout,
    scheduleLoadTimeout,
    setCheckoutStatus,
    setCurrentUrl,
    setErrorMessage,
  });

  const {
    handleShouldStartLoadWithRequest,
    handleWebViewError,
    handleWebViewHttpError,
  } = createBNPLWebViewErrorHandlers({
    apiBaseUrl,
    bnplUrl,
    clearPendingLoadTimeout,
    currentUrl,
    documentUrlRef,
    merchantDomain,
    merchantSlug,
    paymentStartRecordedRef,
    recordCheckoutFailure,
    returnToAppFromProviderExit,
    scheduleLoadTimeout,
    setCheckoutStatus,
    setCurrentUrl,
    setErrorMessage,
    statusRef,
    trackDocumentUrl,
  });

  const canContinueInBrowser = canOfferExternalBrowserFallback({
    bnplUrl,
    errorMessage,
    gateway,
    isValid: validatedParams.isValid,
  });

  return {
    amount,
    bnplUrl,
    canContinueInBrowser,
    currentUrl,
    errorMessage,
    externalBrowserNotice: externalHandoff.externalBrowserNotice,
    gatewayName: getBNPLGatewayName(gateway),
    handleCheckExternalBrowserStatus:
      externalHandoff.handleCheckExternalBrowserStatus,
    handleClose,
    handleLoadEnd,
    handleLoadStart,
    handleNavigationChange,
    handleOpenExternalBrowser: externalHandoff.handleOpenExternalBrowser,
    handleOpenWindow,
    handleRetry,
    handleShouldStartLoadWithRequest,
    handleWebViewError,
    handleWebViewHttpError,
    handleWebViewMessage,
    isCheckingExternalStatus: externalHandoff.isCheckingExternalStatus,
    isExternalBrowserActive: externalHandoff.isExternalBrowserActive,
    status,
    validatedParams,
    webViewRef,
  };
}
