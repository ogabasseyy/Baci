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
import { ChatwootLauncherOverlayStyle } from './chatwoot-launcher-overlay-style';
import { ChatwootInlineCartBridge } from './ogabassey/components/chat/chatwoot-inline-cart-bridge';
import {
  type ChatwootWidgetConfig,
  useChatwootWidgetLifecycle,
} from './use-chatwoot-widget-lifecycle';

export type { ChatwootWidgetConfig };

const ChatwootSupportActiveContext = createContext(false);

export function useChatwootSupportActive(): boolean {
  return useContext(ChatwootSupportActiveContext);
}

/**
 * Isolates Chatwoot's `usePathname()` lifecycle read behind `<Suspense>` so
 * prerendering routes with uncached dynamic segments never blocks storefront
 * children outside Suspense.
 */
function ChatwootWidgetRuntime({
  config,
  onWidgetStartedChange,
}: {
  config: ChatwootWidgetConfig | null;
  onWidgetStartedChange: (started: boolean) => void;
}) {
  const widgetStarted = useChatwootWidgetLifecycle(config);
  useChatwootCustomerLink(config?.storeSlug, widgetStarted);

  useLayoutEffect(() => {
    onWidgetStartedChange(widgetStarted);
  }, [onWidgetStartedChange, widgetStarted]);

  useEffect(() => () => onWidgetStartedChange(false), [onWidgetStartedChange]);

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
  children,
}: {
  config: ChatwootWidgetConfig | null;
  children: ReactNode;
}) {
  const [widgetStarted, setWidgetStarted] = useState(false);

  return (
    <ChatwootSupportActiveContext.Provider value={widgetStarted}>
      {children}
      <Suspense fallback={null}>
        <ChatwootWidgetRuntime
          config={config}
          onWidgetStartedChange={setWidgetStarted}
        />
      </Suspense>
    </ChatwootSupportActiveContext.Provider>
  );
}
