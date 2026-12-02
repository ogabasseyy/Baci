'use client';

import dynamic from 'next/dynamic';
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
import { ChatwootLauncherOverlayStyle } from './chatwoot-launcher-overlay-style';
import {
  type ChatwootWidgetConfig,
  getChatwootWidgetConfigKey,
  useChatwootWidgetLifecycle,
} from './use-chatwoot-widget-lifecycle';

let bridgeLoaderPromise: Promise<
  typeof import('./ogabassey/components/chat/chatwoot-inline-cart-bridge').ChatwootInlineCartBridge
> | null = null;

function loadChatwootInlineCartBridge() {
  bridgeLoaderPromise ??= import(
    './ogabassey/components/chat/chatwoot-inline-cart-bridge'
  )
    .then((mod) => mod.ChatwootInlineCartBridge)
    .catch((error: unknown) => {
      bridgeLoaderPromise = null;
      throw error;
    });
  return bridgeLoaderPromise;
}

const ChatwootInlineCartBridge = dynamic(loadChatwootInlineCartBridge, {
  ssr: false,
});

function preloadChatwootInlineCartBridge() {
  void loadChatwootInlineCartBridge().catch(() => undefined);
}

export {
  CHATWOOT_OPEN_EVENT,
  requestChatwootOpen,
} from './request-chatwoot-open';
export type { ChatwootWidgetConfig };

const ChatwootSupportActiveContext = createContext(false);
const ChatwootLauncherSuppressedContext = createContext(false);

export function useChatwootSupportActive(): boolean {
  return useContext(ChatwootSupportActiveContext);
}

export function useChatwootLauncherSuppressed(): boolean {
  return useContext(ChatwootLauncherSuppressedContext);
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
      {widgetStarted && config ? (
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
  const launcherSuppressed =
    configPending || (Boolean(configKey) && fallbackKey !== configKey);

  return (
    <ChatwootSupportActiveContext.Provider value={widgetStarted}>
      <ChatwootLauncherSuppressedContext.Provider value={launcherSuppressed}>
        {children}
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
