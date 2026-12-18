import {
  type MutableRefObject,
  type RefObject,
  useEffect,
  useRef,
} from 'react';
import {
  BNPL_LOAD_TIMEOUT_MESSAGE,
  BNPL_LOAD_TIMEOUT_MS,
} from './bnpl-checkout.helpers';
import { createBNPLCheckoutAppNavigation } from './bnpl-checkout-app-navigation';

interface BNPLLoadTimersInput<TStatus extends string> {
  loadTimeoutRef: RefObject<ReturnType<typeof setTimeout> | null>;
  setCheckoutStatus: (status: TStatus) => void;
  setErrorMessage: (message: string | null) => void;
  statusRef: RefObject<TStatus>;
}

export function createBNPLLoadTimers<TStatus extends string>({
  loadTimeoutRef,
  setCheckoutStatus,
  setErrorMessage,
  statusRef,
}: BNPLLoadTimersInput<TStatus>) {
  const clearPendingLoadTimeout = () => {
    if (loadTimeoutRef.current) {
      clearTimeout(loadTimeoutRef.current);
      loadTimeoutRef.current = null;
    }
  };

  const scheduleLoadTimeout = () => {
    clearPendingLoadTimeout();
    loadTimeoutRef.current = setTimeout(() => {
      loadTimeoutRef.current = null;
      if (statusRef.current !== 'loading') {
        return;
      }
      setErrorMessage(BNPL_LOAD_TIMEOUT_MESSAGE);
      setCheckoutStatus('error' as TStatus);
    }, BNPL_LOAD_TIMEOUT_MS);
  };

  return {
    clearPendingLoadTimeout,
    scheduleLoadTimeout,
  };
}

/**
 * Owns BNPL WebView timeout and deferred navigation timers plus unmount cleanup.
 */
export function useBNPLControllerLifecycle<TStatus extends string>({
  bnplUrl,
  setCheckoutStatus,
  setErrorMessage,
  statusRef,
}: {
  bnplUrl: string;
  setCheckoutStatus: (status: TStatus) => void;
  setErrorMessage: (message: string | null) => void;
  statusRef: MutableRefObject<TStatus>;
}) {
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const documentUrlRef = useRef(bnplUrl);
  const appNavigationRef = useRef<ReturnType<
    typeof createBNPLCheckoutAppNavigation
  > | null>(null);

  const trackDocumentUrl = (url: unknown) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      documentUrlRef.current = url;
    }
  };

  const getAppNavigation = () => {
    if (appNavigationRef.current === null) {
      appNavigationRef.current = createBNPLCheckoutAppNavigation();
    }
    return appNavigationRef.current;
  };

  const getLoadTimers = () =>
    createBNPLLoadTimers({
      loadTimeoutRef,
      setCheckoutStatus,
      setErrorMessage,
      statusRef,
    });

  useEffect(
    () => () => {
      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }
      appNavigationRef.current?.cancelOrderSuccessNavigation();
    },
    []
  );

  return {
    clearPendingLoadTimeout: () => getLoadTimers().clearPendingLoadTimeout(),
    documentUrlRef,
    getAppNavigation,
    scheduleLoadTimeout: () => getLoadTimers().scheduleLoadTimeout(),
    scheduleOrderSuccess: (
      params: Parameters<
        ReturnType<
          typeof createBNPLCheckoutAppNavigation
        >['scheduleOrderSuccess']
      >[0]
    ) => getAppNavigation().scheduleOrderSuccess(params),
    trackDocumentUrl,
  };
}
