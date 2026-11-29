import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useState } from 'react';
import { installChatwootMessageGuard } from './chatwoot-inbound-message-guard';
import { chatwootSdkUrl } from './chatwoot-sdk-url';
import {
  reconcileChatwootTenant,
  sealChatwootWidget,
} from './chatwoot-tenant-isolation';
import { containPreviousChatwootTenant } from './contain-chatwoot-previous-tenant';
import { reloadChatwootTenantDocument } from './reload-chatwoot-tenant-document';

export type ChatwootWidgetConfig = {
  platformOrigin: string;
  storefrontOrigin: string;
  websiteToken: string;
  storeSlug: string;
  checkoutEnabled?: boolean;
  oxygenHostedOrigins?: readonly string[];
  oxygenSelfieOrigins?: readonly string[];
};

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

function isExactHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.origin === value &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function isCartOrCheckoutPath(
  pathname: string | null,
  storeSlug: string | undefined
): boolean {
  const segments = pathname?.split('/').filter(Boolean);
  if (!segments?.length) return false;
  const routeIndex = segments[0] === storeSlug ? 1 : 0;
  return segments[routeIndex] === 'cart' || segments[routeIndex] === 'checkout';
}

export function getChatwootWidgetConfigKey(
  config: ChatwootWidgetConfig | null
): string {
  if (
    !config ||
    !isExactHttpsOrigin(config.platformOrigin) ||
    !isExactHttpsOrigin(config.storefrontOrigin) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(config.websiteToken) ||
    config.storeSlug.length === 0
  ) {
    return '';
  }
  return `${config.platformOrigin}|${config.storefrontOrigin}|${config.websiteToken}`;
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
        return;
      }
      if (clearPreviousTenant()) reloadChatwootTenantDocument();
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
    const scriptId = 'baci-chatwoot-sdk';
    const existingScript = document.getElementById(
      scriptId
    ) as HTMLScriptElement | null;
    const runOrFallback = () => {
      if (!active) {
        return;
      }
      if (!widgetWindow.chatwootSDK) {
        if (!widgetWindow.__baciChatwootRunStarted) {
          markFallback();
        }
        return;
      }
      if (widgetWindow.__baciChatwootRunStarted) {
        return;
      }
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
          initializedWidget?.toggleBubbleVisibility?.('hide');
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
    let attachedScript: HTMLScriptElement | null = null;
    const onScriptLoad = () => {
      if (attachedScript) {
        attachedScript.dataset.baciLoaded = 'true';
      }
      runOrFallback();
    };
    const onScriptError = () => {
      if (attachedScript) {
        attachedScript.dataset.baciErrored = 'true';
        if (attachedScript.isConnected) {
          attachedScript.remove();
        }
      }
      markFallback();
    };
    const cleanup = () => {
      active = false;
      window.removeEventListener('chatwoot:ready', onReady);
      if (attachedScript) {
        attachedScript.removeEventListener('load', onScriptLoad);
        attachedScript.removeEventListener('error', onScriptError);
      }
      safeHide(); // The ready handler shows the bubble later.
      setActiveWidgetKey(null);
    };

    if (existingScript) {
      if (existingScript.dataset.baciErrored === 'true') {
        markFallback();
        return cleanup;
      }
      if (widgetWindow.chatwootSDK) {
        runOrFallback();
        return cleanup;
      }
      if (
        existingScript.dataset.baciLoaded === 'true' &&
        !widgetWindow.__baciChatwootRunStarted
      ) {
        markFallback();
        return cleanup;
      }
      attachedScript = existingScript;
      existingScript.addEventListener('load', onScriptLoad, { once: true });
      existingScript.addEventListener('error', onScriptError, { once: true });
      return cleanup;
    }

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = chatwootSdkUrl(platformOrigin);
    script.async = true;
    script.defer = true;
    attachedScript = script;
    script.addEventListener('load', onScriptLoad, { once: true });
    script.addEventListener('error', onScriptError, { once: true });
    document.head.appendChild(script);
    return cleanup;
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
