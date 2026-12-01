import { sealChatwootWidget } from './chatwoot-tenant-isolation';
import type { ChatwootWidgetWindow } from './run-chatwoot-widget-sdk';

function hideBubbleSafely(widgetWindow: ChatwootWidgetWindow): void {
  try {
    widgetWindow.$chatwoot?.toggleBubbleVisibility?.('hide');
  } catch {
    // The SDK throws before its bubble holder exists.
  }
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
    hideBubbleSafely(widgetWindow);
    return false;
  }
  try {
    // v4.19.1 reset() removes the cookies, then reloads its iframe.
    previousWidget.reset();
  } catch {
    hideBubbleSafely(widgetWindow);
    return false;
  }
  hideBubbleSafely(widgetWindow);
  // Keep the reloading iframe from rewriting the old cookie.
  sealChatwootWidget(widgetWindow);
  widgetWindow.__baciChatwootRunStarted = false;
  widgetWindow.__baciChatwootConfigKey = undefined;
  widgetWindow.__baciChatwootReadyKey = undefined;
  return true;
}
