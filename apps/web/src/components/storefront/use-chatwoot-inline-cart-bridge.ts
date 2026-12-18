'use client';

import { useEffect, useState } from 'react';
import {
  type ChatwootInlineCartBridgeModule,
  getCachedChatwootInlineCartBridge,
  loadChatwootInlineCartBridge,
} from './chatwoot-inline-cart-bridge-loader';

/**
 * Loads `ChatwootInlineCartBridge` only when `enabled` is true, contains chunk
 * failures safely, and retries on `online` events so a recovered chunk mounts
 * without requiring a full page reload.
 */
export function useChatwootInlineCartBridge(
  enabled: boolean
): ChatwootInlineCartBridgeModule | null {
  const [Bridge, setBridge] = useState<ChatwootInlineCartBridgeModule | null>(
    () => (enabled ? getCachedChatwootInlineCartBridge() : null)
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!enabled || Bridge || loadFailed) return;
    let active = true;

    const cached = getCachedChatwootInlineCartBridge();
    if (cached) {
      setBridge(() => cached);
      return;
    }

    void loadChatwootInlineCartBridge().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setBridge(() => loaded);
      } else {
        setLoadFailed(true);
      }
    });

    return () => {
      active = false;
    };
  }, [Bridge, enabled, loadFailed]);

  useEffect(() => {
    if (!enabled || !loadFailed || Bridge) return;
    const handleOnline = () => {
      setLoadFailed(false);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [Bridge, enabled, loadFailed]);

  return enabled ? Bridge : null;
}
