'use client';
import { useEffect } from 'react';
import {
  getCartFromStorage,
  getSharedCartImportReceipt,
  saveCartToStorage,
} from './cart-storage';
import { isTerminalCart } from './shared-cart-queue';
import { stripUnconfirmedDisplayLines } from './shared-cart-storage';
import { unimportedTerminalLines } from './terminal-cart-cache';
import type { SharedCartRuntime } from './use-shared-cart-runtime';
/** Persist only confirmed display data after legacy import completes. */
export function useCartDisplayCache(context: SharedCartRuntime) {
  const { bindingPending, enabled, state, sessionGeneration, merchantSlug } =
    context;
  // The display cache mirrors confirmed state only once the legacy
  // import resolves: persisting earlier would overwrite the import
  // source before its receipt exists.
  useEffect(() => {
    // Skip the merchant-switch transition commit: the reducer state still
    // belongs to the previous session while the slug already names the
    // next one, so persisting here would file A's lines under B's key.
    if (
      !enabled ||
      bindingPending ||
      state.generation !== sessionGeneration ||
      (state.importStatus !== 'done' && state.importStatus !== 'skipped')
    )
      return;
    // A terminal snapshot adopted via polling/send-queue must not erase
    // unimported device lines still held only in storage: the next
    // provisioning reads that storage cache (and filters consumed
    // mirrors), so leave it untouched while such lines remain. Consumed
    // mirrors (receipt/server-line) still fall through so the cache
    // clears as before.
    if (state.confirmed !== null && isTerminalCart(state.confirmed)) {
      const preserved =
        state.unimportedCache.length > 0 ||
        unimportedTerminalLines(
          getCartFromStorage(merchantSlug),
          state.confirmed.cartId,
          getSharedCartImportReceipt(merchantSlug)
        ).length > 0;
      if (preserved) return;
    }
    saveCartToStorage(
      stripUnconfirmedDisplayLines(state.display),
      merchantSlug
    );
  }, [
    bindingPending,
    enabled,
    merchantSlug,
    sessionGeneration,
    state.confirmed,
    state.display,
    state.generation,
    state.importStatus,
    state.unimportedCache,
  ]);
}
