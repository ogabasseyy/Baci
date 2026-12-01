import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useState } from 'react';
import { installChatwootMessageGuard } from './chatwoot-inbound-message-guard';
import {
  reconcileChatwootTenant,
  sealChatwootWidget,
} from './chatwoot-tenant-isolation';
import {
  type ChatwootWidgetConfig,
  getChatwootWidgetConfigKey,
} from './chatwoot-widget-config';
import { containPreviousChatwootTenant } from './contain-chatwoot-previous-tenant';
import { loadChatwootSdkScript } from './load-chatwoot-sdk-script';
import { reloadChatwootTenantDocument } from './reload-chatwoot-tenant-document';

export type { ChatwootWidgetConfig };
export { getChatwootWidgetConfigKey };

type ChatwootWidgetWindow = Window & {
  chatwootSDK?: {
    run: (options: { websiteToken: string; baseUrl: string }) => void;
  };
  $chatwoot?: {
    baseUrl?: string;
    hasLoaded?: boolean;
    reset?: () => void;
    toggleBubbleVisibility?: (visibility: 'show' | 'hide') => void;
    websiteToken?: string;
  };
  chatwootSettings?: Record<string, unknown>;
  __baciChatwootRunStarted?: boolean;
  __baciChatwootConfigKey?: string;
  __baciChatwootReadyKey?: string;
  __baciChatwootContainedKey?: string;
  __baciChatwootPendingContainKey?: string;
};

function isCartOrCheckoutPath(
  pathname: string | null,
  storeSlug: string | undefined
): boolean {
  const segments = pathname?.split('/').filter(Boolean);
  if (!segments?.length) return false;
  const routeIndex = segments[0] === storeSlug ? 1 : 0;
  return segments[routeIndex] === 'cart' || segments[routeIndex] === 'checkout';
}

/**
 * Owns the Chatwoot widget lifecycle: SDK loading, readiness validation,
 * tenant resets, cart/checkout deferral and cleanup. Returns true once the
 * widget for the current tenant configuration is ready.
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
    const getCurrentWidget = () => widgetWindow.$chatwoot;
    const safeHide = () => {
      try {
        widgetWindow.$chatwoot?.toggleBubbleVisibility?.('hide');
      } catch {
        // The SDK throws before its bubble holder exists.
      }
    };
    const clearPreviousTenant = (): boolean => {
      const previousWidget = widgetWindow.$chatwoot;
      if (!previousWidget?.reset) {
        safeHide();
        setActiveWidgetKey(null);
        return false;
      }
      try {
        // v4.19.1 reset() removes the cookies, then reloads its iframe.
        previousWidget.reset();
      } catch {
        safeHide();
        setActiveWidgetKey(null);
        return false;
      }
      safeHide();
      // Keep the reloading iframe from rewriting the old cookie.
      sealChatwootWidget(widgetWindow);
      widgetWindow.__baciChatwootRunStarted = false;
      widgetWindow.__baciChatwootConfigKey = undefined;
      widgetWindow.__baciChatwootReadyKey = undefined;
      setActiveWidgetKey(null);
      return true;
    };

    const activeTenantKey = widgetWindow.__baciChatwootConfigKey;
    if (activeTenantKey && configKey && activeTenantKey !== configKey) {
      if (isCartOrCheckoutPath(pathname, storeSlug)) {
        // Keep shopper-entered cart/checkout state intact. The prior widget
        // stays hidden and tenant switching resumes on the next safe route.
        containPreviousChatwootTenant(widgetWindow);
        setActiveWidgetKey(null);
        setFallbackKey(configKey);
        return;
      }
      if (clearPreviousTenant()) {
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
      containPreviousChatwootTenant(widgetWindow);
      setActiveWidgetKey(null);
      setFallbackKey(configKey || null);
      return;
    }

    const markFallback = () => {
      if (!active) return;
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
      safeHide();
      markFallback();
      return;
    }

    setFallbackKey(null);

    if (
      widgetWindow.__baciChatwootRunStarted &&
      widgetWindow.__baciChatwootConfigKey === configKey &&
      widgetWindow.__baciChatwootReadyKey === configKey &&
      widgetWindow.$chatwoot?.websiteToken === websiteToken &&
      widgetWindow.$chatwoot?.baseUrl === platformOrigin
    ) {
      widgetWindow.__baciChatwootContainedKey = undefined;
      widgetWindow.$chatwoot.toggleBubbleVisibility?.('show');
      setActiveWidgetKey(configKey);
    }

    installChatwootMessageGuard(platformOrigin);
    widgetWindow.chatwootSettings ??= {};

    const runOrFallback = () => {
      if (!active) return;
      if (!widgetWindow.chatwootSDK) {
        if (!widgetWindow.__baciChatwootRunStarted) {
          markFallback();
        }
        return;
      }
      if (widgetWindow.__baciChatwootRunStarted) return;
      const unownedWidget = getCurrentWidget();
      if (unownedWidget) {
        safeHide();
        markFallback();
        return;
      }
      reconcileChatwootTenant(configKey);
      widgetWindow.__baciChatwootRunStarted = true;
      widgetWindow.__baciChatwootConfigKey = configKey;
      try {
        widgetWindow.chatwootSDK.run({
          websiteToken,
          baseUrl: platformOrigin,
        });
        const initializedWidget = getCurrentWidget();
        if (
          initializedWidget &&
          ((initializedWidget.websiteToken !== undefined &&
            initializedWidget.websiteToken !== websiteToken) ||
            (initializedWidget.baseUrl !== undefined &&
              initializedWidget.baseUrl !== platformOrigin))
        ) {
          widgetWindow.__baciChatwootRunStarted = false;
          widgetWindow.__baciChatwootConfigKey = undefined;
          widgetWindow.__baciChatwootReadyKey = undefined;
          initializedWidget.toggleBubbleVisibility?.('hide');
          markFallback();
        }
      } catch {
        widgetWindow.__baciChatwootRunStarted = false;
        widgetWindow.__baciChatwootConfigKey = undefined;
        markFallback();
      }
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
        readyWidget.websiteToken !== websiteToken ||
        readyWidget.baseUrl !== platformOrigin
      ) {
        readyWidget?.toggleBubbleVisibility?.('hide');
        widgetWindow.__baciChatwootRunStarted = false;
        widgetWindow.__baciChatwootConfigKey = undefined;
        widgetWindow.__baciChatwootReadyKey = undefined;
        markFallback();
        return;
      }
      widgetWindow.__baciChatwootReadyKey = configKey;
      // A navigation between run() and ready hid the bubble in cleanup and the
      // replacement effect could not restore it yet, so show it here.
      readyWidget.toggleBubbleVisibility?.('show');
      setFallbackKey(null);
      setActiveWidgetKey(configKey);
    };
    window.addEventListener('chatwoot:ready', onReady);

    const detachScript = loadChatwootSdkScript({
      platformOrigin,
      hasSdk: () => Boolean(widgetWindow.chatwootSDK),
      hasRunStarted: () => Boolean(widgetWindow.__baciChatwootRunStarted),
      onLoad: runOrFallback,
      onError: markFallback,
    });

    return () => {
      active = false;
      window.removeEventListener('chatwoot:ready', onReady);
      detachScript();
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
