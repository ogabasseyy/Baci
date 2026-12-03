import type { ComponentProps, ComponentType } from 'react';
import { logger } from '@/lib/logger';
import type { ChatwootInlineCartBridge as ChatwootInlineCartBridgeComponent } from './ogabassey/components/chat/chatwoot-inline-cart-bridge';

export type ChatwootInlineCartBridgeProps = ComponentProps<
  typeof ChatwootInlineCartBridgeComponent
>;

export type ChatwootInlineCartBridgeModule =
  ComponentType<ChatwootInlineCartBridgeProps>;

let cachedBridge: ChatwootInlineCartBridgeModule | null = null;
let bridgeLoaderPromise: Promise<ChatwootInlineCartBridgeModule | null> | null =
  null;

export function getCachedChatwootInlineCartBridge(): ChatwootInlineCartBridgeModule | null {
  return cachedBridge;
}

/**
 * Deduplicates dynamic loading of `ChatwootInlineCartBridge` and contains chunk
 * failures by resolving to `null` and clearing the in-flight promise so callers
 * can retry safely without crashing the storefront.
 */
export function loadChatwootInlineCartBridge(): Promise<ChatwootInlineCartBridgeModule | null> {
  if (cachedBridge) {
    return Promise.resolve(cachedBridge);
  }

  bridgeLoaderPromise ??= import(
    './ogabassey/components/chat/chatwoot-inline-cart-bridge'
  )
    .then((mod) => {
      cachedBridge = mod.ChatwootInlineCartBridge;
      return cachedBridge;
    })
    .catch((error: unknown) => {
      bridgeLoaderPromise = null;
      logger.warn({
        message: 'Failed to load ChatwootInlineCartBridge chunk',
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

  return bridgeLoaderPromise;
}

export function preloadChatwootInlineCartBridge(): void {
  void loadChatwootInlineCartBridge();
}
