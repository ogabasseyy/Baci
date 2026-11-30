import {
  reconcileChatwootTenant,
  sealChatwootWidget,
} from './chatwoot-tenant-isolation';

export type ChatwootSdkInstance = {
  baseUrl?: string;
  hasLoaded?: boolean;
  reset?: () => void;
  toggle?: (state?: 'open' | 'close') => void;
  toggleBubbleVisibility?: (visibility: 'show' | 'hide') => void;
  websiteToken?: string;
};

export type ChatwootWidgetWindow = Window & {
  chatwootSDK?: {
    run: (options: { websiteToken: string; baseUrl: string }) => void;
  };
  $chatwoot?: ChatwootSdkInstance;
  chatwootSettings?: Record<string, unknown>;
  __baciChatwootRunStarted?: boolean;
  __baciChatwootConfigKey?: string;
  __baciChatwootReadyKey?: string;
  __baciChatwootContainedKey?: string;
  __baciChatwootPendingContainKey?: string;
};

export function isCartOrCheckoutPath(
  pathname: string | null,
  storeSlug: string | undefined
): boolean {
  const segments = pathname?.split('/').filter(Boolean);
  if (!segments?.length) return false;
  const routeIndex = segments[0] === storeSlug ? 1 : 0;
  return segments[routeIndex] === 'cart' || segments[routeIndex] === 'checkout';
}

export function safeHideChatwootBubble(
  widgetWindow: ChatwootWidgetWindow
): void {
  try {
    widgetWindow.$chatwoot?.toggleBubbleVisibility?.('hide');
  } catch {
    // The SDK throws before its bubble holder exists.
  }
}

export function isMatchingChatwootWidget(
  widget: ChatwootSdkInstance | undefined,
  websiteToken: string,
  platformOrigin: string
): boolean {
  return (
    widget?.websiteToken === websiteToken && widget?.baseUrl === platformOrigin
  );
}

export function isReadyChatwootTenant(
  widgetWindow: ChatwootWidgetWindow,
  configKey: string,
  websiteToken: string,
  platformOrigin: string
): boolean {
  return (
    Boolean(widgetWindow.__baciChatwootRunStarted) &&
    widgetWindow.__baciChatwootConfigKey === configKey &&
    widgetWindow.__baciChatwootReadyKey === configKey &&
    isMatchingChatwootWidget(
      widgetWindow.$chatwoot,
      websiteToken,
      platformOrigin
    )
  );
}

export function clearChatwootRunOwnership(
  widgetWindow: ChatwootWidgetWindow
): void {
  widgetWindow.__baciChatwootRunStarted = false;
  widgetWindow.__baciChatwootConfigKey = undefined;
  widgetWindow.__baciChatwootReadyKey = undefined;
}

/**
 * Resets and seals a prior tenant's Chatwoot instance before switching tenants.
 * Returns true if reset succeeded and document reload may proceed safely.
 */
export function clearPreviousChatwootTenant(
  widgetWindow: ChatwootWidgetWindow
): boolean {
  const previousWidget = widgetWindow.$chatwoot;
  if (!previousWidget?.reset) {
    safeHideChatwootBubble(widgetWindow);
    return false;
  }
  try {
    // v4.19.1 reset() removes the cookies, then reloads its iframe.
    previousWidget.reset();
  } catch {
    safeHideChatwootBubble(widgetWindow);
    return false;
  }
  safeHideChatwootBubble(widgetWindow);
  // Keep the reloading iframe from rewriting the old cookie.
  sealChatwootWidget(widgetWindow);
  clearChatwootRunOwnership(widgetWindow);
  return true;
}

/**
 * Runs `chatwootSDK.run` for the verified tenant configuration. Returns true
 * when ownership was claimed cleanly, or false when the caller should mark
 * fallback.
 */
export function runChatwootWidgetSdk({
  widgetWindow,
  configKey,
  websiteToken,
  platformOrigin,
}: {
  widgetWindow: ChatwootWidgetWindow;
  configKey: string;
  websiteToken: string;
  platformOrigin: string;
}): boolean {
  if (!widgetWindow.chatwootSDK) {
    return Boolean(widgetWindow.__baciChatwootRunStarted);
  }
  if (widgetWindow.__baciChatwootRunStarted) {
    return true;
  }
  const getCurrentWidget = () => widgetWindow.$chatwoot;
  if (getCurrentWidget()) {
    safeHideChatwootBubble(widgetWindow);
    return false;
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
      clearChatwootRunOwnership(widgetWindow);
      initializedWidget.toggleBubbleVisibility?.('hide');
      return false;
    }
    return true;
  } catch {
    clearChatwootRunOwnership(widgetWindow);
    return false;
  }
}
