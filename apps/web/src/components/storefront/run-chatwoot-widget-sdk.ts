import { reconcileChatwootTenant } from './chatwoot-tenant-isolation';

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
    try {
      widgetWindow.$chatwoot?.toggleBubbleVisibility?.('hide');
    } catch {
      // The SDK throws before its bubble holder exists.
    }
    return false;
  }

  reconcileChatwootTenant(configKey);
  widgetWindow.__baciChatwootRunStarted = true;
  widgetWindow.__baciChatwootConfigKey = configKey;

  const clearOwnership = () => {
    widgetWindow.__baciChatwootRunStarted = false;
    widgetWindow.__baciChatwootConfigKey = undefined;
    widgetWindow.__baciChatwootReadyKey = undefined;
  };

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
      clearOwnership();
      try {
        initializedWidget.toggleBubbleVisibility?.('hide');
      } catch {
        // Ignore if the SDK bubble holder is not ready yet.
      }
      return false;
    }
    return true;
  } catch {
    clearOwnership();
    return false;
  }
}
