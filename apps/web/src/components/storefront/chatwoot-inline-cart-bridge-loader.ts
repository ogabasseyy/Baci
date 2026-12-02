import type { ComponentProps, ComponentType } from 'react';
import { logger } from '@/lib/logger';
import type { ChatwootInlineCartBridge as ChatwootInlineCartBridgeComponent } from './ogabassey/components/chat/chatwoot-inline-cart-bridge';

type ChatwootInlineCartBridgeProps = ComponentProps<
  typeof ChatwootInlineCartBridgeComponent
>;

type BridgeComponent = ComponentType<ChatwootInlineCartBridgeProps>;

const NoopChatwootInlineCartBridge: BridgeComponent = () => null;

let bridgeLoaderPromise: Promise<BridgeComponent> | null = null;

/**
 * Deduplicates dynamic loading of `ChatwootInlineCartBridge` and contains chunk
 * failures so an optional support widget error never crashes the storefront.
 */
export function loadChatwootInlineCartBridge(): Promise<BridgeComponent> {
  bridgeLoaderPromise ??= import(
    './ogabassey/components/chat/chatwoot-inline-cart-bridge'
  )
    .then((mod) => mod.ChatwootInlineCartBridge)
    .catch((error: unknown) => {
      bridgeLoaderPromise = null;
      logger.warn({
        message: 'Failed to load ChatwootInlineCartBridge chunk',
        error: error instanceof Error ? error.message : String(error),
      });
      return NoopChatwootInlineCartBridge;
    });

  return bridgeLoaderPromise;
}

export function preloadChatwootInlineCartBridge(): void {
  void loadChatwootInlineCartBridge();
}
