import { useChatwootCustomerLink } from '@/hooks/use-chatwoot-customer-link';
import type { ChatwootWidgetConfig } from './chatwoot-widget-config';
import { useChatwootInlineCartBridge } from './use-chatwoot-inline-cart-bridge';

export default function ChatwootActiveAddons({
  config,
}: {
  config: ChatwootWidgetConfig;
}) {
  useChatwootCustomerLink(config.storeSlug, true);
  const ChatwootInlineCartBridge = useChatwootInlineCartBridge(true);

  return ChatwootInlineCartBridge ? (
    <ChatwootInlineCartBridge
      storeSlug={config.storeSlug}
      widgetOrigin={config.platformOrigin}
      checkoutEnabled={config.checkoutEnabled === true}
      oxygenHostedOrigins={config.oxygenHostedOrigins}
      oxygenSelfieOrigins={config.oxygenSelfieOrigins}
    />
  ) : null;
}
