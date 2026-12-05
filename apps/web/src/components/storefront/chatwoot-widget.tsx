'use client';

import {
  createContext,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import { useChatwootCustomerLink } from '@/hooks/use-chatwoot-customer-link';
import { preloadChatwootInlineCartBridge } from './chatwoot-inline-cart-bridge-loader';
import { ChatwootLauncherOverlayStyle } from './chatwoot-launcher-overlay-style';
import { useChatwootInlineCartBridge } from './use-chatwoot-inline-cart-bridge';
import {
  type ChatwootWidgetConfig,
  getChatwootWidgetConfigKey,
  useChatwootWidgetLifecycle,
} from './use-chatwoot-widget-lifecycle';

export {
  CHATWOOT_OPEN_EVENT,
  requestChatwootOpen,
} from './request-chatwoot-open';
export type { ChatwootWidgetConfig };

const ChatwootSupportActiveContext = createContext(false);
const ChatwootLauncherSuppressedContext = createContext(false);
const ChatwootOpenAvailableContext = createContext(false);

export function useChatwootSupportActive(): boolean {
  return useContext(ChatwootSupportActiveContext);
}

export function useChatwootLauncherSuppressed(): boolean {
  return useContext(ChatwootLauncherSuppressedContext);
}

/** True when an explicit open request can start the configured widget. */
export function useChatwootOpenAvailable(): boolean {
  return useContext(ChatwootOpenAvailableContext);
}

/**
 * Isolates Chatwoot's `usePathname()` lifecycle read behind `<Suspense>` so
 * prerendering routes with uncached dynamic segments never blocks storefront
 * children outside Suspense.
 */
function ChatwootWidgetRuntime({
  config,
  onWidgetStartedChange,
  onFallbackKeyChange,
}: {
  config: ChatwootWidgetConfig | null;
  onWidgetStartedChange: (started: boolean) => void;
  onFallbackKeyChange: (fallbackKey: string | null) => void;
}) {
  const widgetStarted = useChatwootWidgetLifecycle(config, {
    onFallbackKeyChange,
    onLoadStart: preloadChatwootInlineCartBridge,
  });
  useChatwootCustomerLink(config?.storeSlug, widgetStarted);
  const ChatwootInlineCartBridge = useChatwootInlineCartBridge(
    widgetStarted && Boolean(config)
  );

  useLayoutEffect(() => {
    onWidgetStartedChange(widgetStarted);
  }, [onWidgetStartedChange, widgetStarted]);

  useEffect(() => {
    return () => {
      onWidgetStartedChange(false);
      onFallbackKeyChange(null);
    };
  }, [onFallbackKeyChange, onWidgetStartedChange]);

  return (
    <>
      {widgetStarted ? <ChatwootLauncherOverlayStyle /> : null}
      {widgetStarted && config && ChatwootInlineCartBridge ? (
        <ChatwootInlineCartBridge
          storeSlug={config.storeSlug}
          widgetOrigin={config.platformOrigin}
          checkoutEnabled={config.checkoutEnabled === true}
          oxygenHostedOrigins={config.oxygenHostedOrigins}
          oxygenSelfieOrigins={config.oxygenSelfieOrigins}
        />
      ) : null}
    </>
  );
}

export function ChatwootWidget({
  config,
  configPending = false,
  children,
}: {
  config: ChatwootWidgetConfig | null;
  configPending?: boolean;
  children: ReactNode;
}) {
  const [widgetStarted, setWidgetStarted] = useState(false);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const configKey = getChatwootWidgetConfigKey(config);
  const openAvailable =
    !configPending && Boolean(configKey) && fallbackKey !== configKey;
  const launcherSuppressed = configPending || openAvailable;

  return (
    <ChatwootSupportActiveContext.Provider value={widgetStarted}>
      <ChatwootLauncherSuppressedContext.Provider value={launcherSuppressed}>
        <ChatwootOpenAvailableContext.Provider value={openAvailable}>
          {children}
        </ChatwootOpenAvailableContext.Provider>
        <Suspense fallback={null}>
          <ChatwootWidgetRuntime
            config={config}
            onWidgetStartedChange={setWidgetStarted}
            onFallbackKeyChange={setFallbackKey}
          />
        </Suspense>
      </ChatwootLauncherSuppressedContext.Provider>
    </ChatwootSupportActiveContext.Provider>
  );
}
