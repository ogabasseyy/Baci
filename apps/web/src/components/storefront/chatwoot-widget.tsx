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
import { preloadChatwootInlineCartBridge } from './chatwoot-inline-cart-bridge-loader';
import { ChatwootLauncherOverlayStyle } from './chatwoot-launcher-overlay-style';
import { directChatEnabled } from './direct-chat-enabled';
import { DirectChatSupport } from './direct-chat-support';
import { useChatwootActiveAddons } from './use-chatwoot-active-addons';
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
  useLayoutEffect(() => {
    onWidgetStartedChange(widgetStarted);
  }, [onWidgetStartedChange, widgetStarted]);

  useEffect(() => {
    return () => {
      onWidgetStartedChange(false);
      onFallbackKeyChange(null);
    };
  }, [onFallbackKeyChange, onWidgetStartedChange]);

  const ChatwootActiveAddons = useChatwootActiveAddons(
    Boolean(widgetStarted && config)
  );

  return (
    <>
      {widgetStarted ? <ChatwootLauncherOverlayStyle /> : null}
      {widgetStarted && config && ChatwootActiveAddons ? (
        <ChatwootActiveAddons config={config} />
      ) : null}
    </>
  );
}

export function ChatwootWidget({
  config,
  configPending = false,
  storefrontSlug,
  children,
}: {
  config: ChatwootWidgetConfig | null;
  configPending?: boolean;
  storefrontSlug?: string;
  children: ReactNode;
}) {
  const [widgetStarted, setWidgetStarted] = useState(false);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const scopedConfig =
    storefrontSlug && config?.storeSlug !== storefrontSlug ? null : config;
  const configKey = getChatwootWidgetConfigKey(scopedConfig);
  const openAvailable =
    !configPending && Boolean(configKey) && fallbackKey !== configKey;
  const direct = directChatEnabled(storefrontSlug ?? scopedConfig?.storeSlug);
  const launcherSuppressed = !direct && (configPending || openAvailable);

  return (
    <ChatwootSupportActiveContext.Provider value={widgetStarted}>
      <ChatwootLauncherSuppressedContext.Provider value={launcherSuppressed}>
        <ChatwootOpenAvailableContext.Provider value={openAvailable && !direct}>
          <DirectChatSupport.Provider
            value={direct && (openAvailable || 'contact')}
          >
            {children}
          </DirectChatSupport.Provider>
        </ChatwootOpenAvailableContext.Provider>
        <Suspense fallback={null}>
          <ChatwootWidgetRuntime
            config={scopedConfig}
            onWidgetStartedChange={setWidgetStarted}
            onFallbackKeyChange={setFallbackKey}
          />
        </Suspense>
      </ChatwootLauncherSuppressedContext.Provider>
    </ChatwootSupportActiveContext.Provider>
  );
}
