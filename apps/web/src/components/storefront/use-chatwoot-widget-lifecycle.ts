import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bindChatwootOpenTriggers } from './bind-chatwoot-open-triggers';
import { installChatwootMessageGuard } from './chatwoot-inbound-message-guard';
import {
  type ChatwootWidgetConfig,
  getChatwootWidgetConfigKey,
} from './chatwoot-widget-config';
import { clearPreviousChatwootTenant } from './clear-previous-chatwoot-tenant';
import { containPreviousChatwootTenant } from './contain-chatwoot-previous-tenant';
import { directChatEnabled } from './direct-chat-enabled';
import {
  CHATWOOT_SCRIPT_ID,
  loadChatwootSdkScript,
} from './load-chatwoot-sdk-script';
import { reloadChatwootTenantDocument } from './reload-chatwoot-tenant-document';
import {
  type ChatwootSdkInstance,
  type ChatwootWidgetWindow,
  runChatwootWidgetSdk,
} from './run-chatwoot-widget-sdk';
import { scheduleChatwootLoad } from './schedule-chatwoot-load';

export type { ChatwootWidgetConfig };
export { getChatwootWidgetConfigKey };

function isCartOrCheckoutPath(
  pathname: string | null,
  storeSlug: string | undefined
): boolean {
  const segments = pathname?.split('/').filter(Boolean);
  if (!segments?.length) return false;
  const route = segments[segments[0] === storeSlug ? 1 : 0];
  return route === 'cart' || route === 'checkout';
}

/**
 * Owns the Chatwoot widget lifecycle: deferred SDK loading, explicit open
 * triggers, readiness validation, tenant resets, cart/checkout deferral and
 * cleanup. Returns true once the widget for the current tenant configuration
 * is ready.
 */
export function useChatwootWidgetLifecycle(
  config: ChatwootWidgetConfig | null,
  options?: {
    onFallbackKeyChange?: (fallbackKey: string | null) => void;
    onDownloadFailure?: (key: string | null) => void;
    onLoadStart?: () => void;
  }
): boolean {
  const pathname = usePathname();
  const [activeWidgetKey, setActiveWidgetKey] = useState<string | null>(null);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const pendingOpenKeyRef = useRef<string | null>(null);
  const onLoadStartRef = useRef(options?.onLoadStart);
  onLoadStartRef.current = options?.onLoadStart;
  const configKey = getChatwootWidgetConfigKey(config);
  const validConfig = Boolean(configKey);
  const platformOrigin = config?.platformOrigin;
  const storefrontOrigin = config?.storefrontOrigin;
  const websiteToken = config?.websiteToken;
  const storeSlug = config?.storeSlug;
  const widgetStarted = Boolean(configKey && activeWidgetKey === configKey);
  const onDownloadFailure = options?.onDownloadFailure;
  const onFallbackKeyChange = options?.onFallbackKeyChange;

  useLayoutEffect(() => {
    onFallbackKeyChange?.(fallbackKey);
  }, [fallbackKey, onFallbackKeyChange]);

  useEffect(() => () => onFallbackKeyChange?.(null), [onFallbackKeyChange]);

  // Contain the previous inbox when the storefront unmounts.
  useEffect(
    () => () => containPreviousChatwootTenant(window as ChatwootWidgetWindow),
    []
  );

  useEffect(() => {
    let active = true;
    const widgetWindow = window as ChatwootWidgetWindow;
    const safeHide = () => {
      try {
        widgetWindow.$chatwoot?.toggleBubbleVisibility?.('hide');
      } catch {
        // The SDK throws before its bubble holder exists.
      }
    };
    const openReadyWidget = (widget: ChatwootSdkInstance | undefined) => {
      try {
        widget?.toggle?.('open');
        pendingOpenKeyRef.current = null;
      } catch {
        // Keep pending open queued if the SDK throws before its iframe mounts.
      }
    };

    const activeTenantKey = widgetWindow.__baciChatwootConfigKey;
    if (activeTenantKey && configKey && activeTenantKey !== configKey) {
      pendingOpenKeyRef.current = null;
      if (isCartOrCheckoutPath(pathname, storeSlug)) {
        // Keep shopper-entered cart/checkout state intact. The prior widget
        // stays hidden and tenant switching resumes on the next safe route.
        containPreviousChatwootTenant(widgetWindow);
        setActiveWidgetKey(null);
        setFallbackKey(configKey);
        return;
      }
      setActiveWidgetKey(null);
      if (clearPreviousChatwootTenant(widgetWindow)) {
        reloadChatwootTenantDocument();
      } else {
        setFallbackKey(configKey);
      }
      return;
    }

    if (
      !platformOrigin ||
      !storefrontOrigin ||
      !websiteToken ||
      !storeSlug ||
      !validConfig ||
      window.location.origin !== storefrontOrigin
    ) {
      pendingOpenKeyRef.current = null;
      containPreviousChatwootTenant(widgetWindow);
      setActiveWidgetKey(null);
      setFallbackKey(configKey || null);
      return;
    }

    if (pendingOpenKeyRef.current && pendingOpenKeyRef.current !== configKey) {
      pendingOpenKeyRef.current = null;
    }

    const markFallback = (retryable = false) => {
      if (!active) return;
      pendingOpenKeyRef.current = null;
      setActiveWidgetKey(null);
      setFallbackKey(retryable ? null : configKey);
    };
    const isMatchingWidget = (widget: ChatwootSdkInstance | undefined) =>
      widget?.websiteToken === websiteToken &&
      widget?.baseUrl === platformOrigin;
    const isReadyTenant = () =>
      Boolean(widgetWindow.__baciChatwootRunStarted) &&
      widgetWindow.__baciChatwootConfigKey === configKey &&
      widgetWindow.__baciChatwootReadyKey === configKey &&
      isMatchingWidget(widgetWindow.$chatwoot);

    if (widgetWindow.__baciChatwootPendingContainKey === configKey) {
      widgetWindow.__baciChatwootPendingContainKey = undefined;
    }

    // A widget created outside this loader cannot be safely assigned to a tenant.
    if (
      widgetWindow.$chatwoot &&
      widgetWindow.__baciChatwootConfigKey !== configKey
    ) {
      pendingOpenKeyRef.current = null;
      safeHide();
      markFallback();
      return;
    }

    setFallbackKey(null);

    if (isReadyTenant()) {
      widgetWindow.__baciChatwootContainedKey = undefined;
      widgetWindow.$chatwoot?.toggleBubbleVisibility?.('show');
      setActiveWidgetKey(configKey);
      if (pendingOpenKeyRef.current === configKey) {
        openReadyWidget(widgetWindow.$chatwoot);
      }
    }

    installChatwootMessageGuard(platformOrigin);
    widgetWindow.chatwootSettings ??= {};

    let cancelScheduledLoad: (() => void) | null = null;
    let detachScript: (() => void) | null = null;
    let loadTriggered = false;

    const sdkPresent = () =>
      Boolean(
        document.getElementById(CHATWOOT_SCRIPT_ID) ||
          widgetWindow.__baciChatwootRunStarted
      );
    const resetAttemptAndFallback = (downloadFailed = false) => {
      if (!active) return;
      detachScript?.();
      detachScript = null;
      loadTriggered = false;
      const retryable =
        downloadFailed && directChatEnabled(storeSlug) && !sdkPresent();
      if (retryable) onDownloadFailure?.(configKey);
      markFallback(retryable);
    };
    const runOrFallback = () => {
      if (!active) return;
      const ok = runChatwootWidgetSdk({
        widgetWindow,
        configKey,
        websiteToken,
        platformOrigin,
      });
      if (!ok) resetAttemptAndFallback();
    };
    const onReady = () => {
      if (
        !active ||
        widgetWindow.__baciChatwootConfigKey !== configKey ||
        !widgetWindow.__baciChatwootRunStarted
      ) {
        return;
      }
      const readyWidget = widgetWindow.$chatwoot;
      if (!readyWidget || !isMatchingWidget(readyWidget)) {
        readyWidget?.toggleBubbleVisibility?.('hide');
        widgetWindow.__baciChatwootRunStarted = false;
        widgetWindow.__baciChatwootConfigKey = undefined;
        widgetWindow.__baciChatwootReadyKey = undefined;
        resetAttemptAndFallback();
        return;
      }
      widgetWindow.__baciChatwootReadyKey = configKey;
      // A navigation between run() and ready hid the bubble in cleanup and the
      // replacement effect could not restore it yet, so show it here.
      readyWidget.toggleBubbleVisibility?.('show');
      setFallbackKey(null);
      setActiveWidgetKey(configKey);
      if (pendingOpenKeyRef.current === configKey) {
        openReadyWidget(readyWidget);
      }
    };
    window.addEventListener('chatwoot:ready', onReady);

    const startLoading = () => {
      if (!active || loadTriggered) return;
      loadTriggered = true;
      onLoadStartRef.current?.();
      cancelScheduledLoad?.();
      cancelScheduledLoad = null;
      detachScript = loadChatwootSdkScript({
        platformOrigin,
        hasSdk: () => Boolean(widgetWindow.chatwootSDK),
        hasRunStarted: () => Boolean(widgetWindow.__baciChatwootRunStarted),
        onLoad: runOrFallback,
        onError: () => resetAttemptAndFallback(true),
      });
    };
    const handleExplicitOpen = () => {
      if (!active) return;
      if (isReadyTenant()) {
        openReadyWidget(widgetWindow.$chatwoot);
        return;
      }
      onDownloadFailure?.(null);
      pendingOpenKeyRef.current = configKey;
      startLoading();
    };

    const detachOpenTriggers = bindChatwootOpenTriggers(handleExplicitOpen);

    if (directChatEnabled(storeSlug)) {
      // A preloaded script alone is not a request to start a support session.
      if (pendingOpenKeyRef.current === configKey && !isReadyTenant()) {
        startLoading();
      }
    } else if (sdkPresent()) {
      startLoading();
    } else {
      cancelScheduledLoad = scheduleChatwootLoad(() => {
        startLoading();
      });
    }

    return () => {
      active = false;
      cancelScheduledLoad?.();
      detachOpenTriggers();
      window.removeEventListener('chatwoot:ready', onReady);
      detachScript?.();
      safeHide(); // The ready handler shows the bubble later.
      setActiveWidgetKey(null);
    };
  }, [
    configKey,
    platformOrigin,
    storefrontOrigin,
    storeSlug,
    pathname,
    websiteToken,
    validConfig,
    onDownloadFailure,
  ]);
  return widgetStarted;
}
