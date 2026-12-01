import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installChatwootMessageGuard } from './chatwoot-inbound-message-guard';
import {
  type ChatwootWidgetConfig,
  getChatwootWidgetConfigKey,
} from './chatwoot-widget-config';
import {
  type ChatwootSdkInstance,
  type ChatwootWidgetWindow,
  clearChatwootRunOwnership,
  clearPreviousChatwootTenant,
  isCartOrCheckoutPath,
  isMatchingChatwootWidget,
  isReadyChatwootTenant,
  runChatwootWidgetSdk,
  safeHideChatwootBubble,
} from './chatwoot-widget-window';
import { containPreviousChatwootTenant } from './contain-chatwoot-previous-tenant';
import {
  CHATWOOT_SCRIPT_ID,
  loadChatwootSdkScript,
} from './load-chatwoot-sdk-script';
import { reloadChatwootTenantDocument } from './reload-chatwoot-tenant-document';
import {
  bindChatwootOpenTriggers,
  scheduleChatwootLoad,
} from './schedule-chatwoot-load';

export type { ChatwootWidgetConfig };
export { getChatwootWidgetConfigKey };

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
  }
): boolean {
  const pathname = usePathname();
  const [activeWidgetKey, setActiveWidgetKey] = useState<string | null>(null);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const pendingOpenKeyRef = useRef<string | null>(null);
  const configKey = getChatwootWidgetConfigKey(config);
  const validConfig = Boolean(configKey);
  const platformOrigin = config?.platformOrigin;
  const storefrontOrigin = config?.storefrontOrigin;
  const websiteToken = config?.websiteToken;
  const storeSlug = config?.storeSlug;
  const widgetStarted = Boolean(configKey && activeWidgetKey === configKey);
  const onFallbackKeyChange = options?.onFallbackKeyChange;

  useLayoutEffect(() => {
    onFallbackKeyChange?.(fallbackKey);
  }, [fallbackKey, onFallbackKeyChange]);

  useEffect(() => () => onFallbackKeyChange?.(null), [onFallbackKeyChange]);

  // Runs only when the whole storefront wrapper unmounts (for example a
  // navigation to an unpublished sibling store), where no replacement effect
  // exists to contain the previous widget.
  useEffect(
    () => () => containPreviousChatwootTenant(window as ChatwootWidgetWindow),
    []
  );

  useEffect(() => {
    let active = true;
    const widgetWindow = window as ChatwootWidgetWindow;
    const safeHide = () => safeHideChatwootBubble(widgetWindow);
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

    const markFallback = () => {
      if (!active) return;
      pendingOpenKeyRef.current = null;
      setActiveWidgetKey(null);
      setFallbackKey(configKey);
    };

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

    if (
      isReadyChatwootTenant(
        widgetWindow,
        configKey,
        websiteToken,
        platformOrigin
      )
    ) {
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

    const resetAttemptAndFallback = () => {
      if (!active) return;
      detachScript?.();
      detachScript = null;
      loadTriggered = false;
      markFallback();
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
      if (
        !readyWidget ||
        !isMatchingChatwootWidget(readyWidget, websiteToken, platformOrigin)
      ) {
        readyWidget?.toggleBubbleVisibility?.('hide');
        clearChatwootRunOwnership(widgetWindow);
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
      cancelScheduledLoad?.();
      cancelScheduledLoad = null;
      detachScript = loadChatwootSdkScript({
        platformOrigin,
        hasSdk: () => Boolean(widgetWindow.chatwootSDK),
        hasRunStarted: () => Boolean(widgetWindow.__baciChatwootRunStarted),
        onLoad: runOrFallback,
        onError: resetAttemptAndFallback,
      });
    };

    const handleExplicitOpen = () => {
      if (!active) return;
      if (
        isReadyChatwootTenant(
          widgetWindow,
          configKey,
          websiteToken,
          platformOrigin
        )
      ) {
        openReadyWidget(widgetWindow.$chatwoot);
        return;
      }
      pendingOpenKeyRef.current = configKey;
      startLoading();
    };

    const detachOpenTriggers = bindChatwootOpenTriggers(handleExplicitOpen);
    const alreadyInjected =
      Boolean(document.getElementById(CHATWOOT_SCRIPT_ID)) ||
      Boolean(widgetWindow.__baciChatwootRunStarted);

    if (alreadyInjected) {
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
  ]);
  return widgetStarted;
}
