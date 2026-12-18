'use client';

import { type CartSnapshot, cartLineIdentity } from '@baci/shared/cart';

import type { Product } from '@/lib/products';

import { shouldSkipEmptyGuestCartFetch } from './cart-hydration-gate';
import { cartProductForLine } from './cart-product-for-line';
import { writeCartSessionHint } from './cart-session-hint';
import { fetchCartVariantPhotos } from './fetch-cart-variant-photos';
import { fillCartGalleries } from './fill-cart-galleries';
import { needsCartProduct } from './needs-cart-product';
import { reconcilePersistedWebSantaRecoveries } from './reconcile-persisted-santa-recovery';
import {
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
} from './shared-cart-client';
import { FETCH_COALESCE_MS } from './shared-cart-hook-support';
import { isTerminalCart } from './shared-cart-queue';
import type { SharedCartRuntime } from './use-shared-cart-runtime';

export function createCartSnapshotActions(context: SharedCartRuntime) {
  const {
    enabled,
    dispatch,
    stateRef,
    generationRef,
    adoptOutcomeRef,
    lastFetchRef,
    hydratingRef,
    pendingHydrationRef,
    latestSnapshotRef,
    linkRunRef,
    optionsRef,
  } = context;

  // Hydrates product shells for lines the cache never saw. Every
  // snapshot path calls this (adopt, poll, foreground refresh,
  // reconcile) so lines another device adds never stick on the
  // fallback shell. Concurrent calls merge into one loop; ids filter
  // against the latest snapshot seen rather than the one that started
  // the loop (a newer snapshot's ids must survive a slow fetch) or the
  // reducer's confirmed lines (null before adoption lands and stale in
  // the dispatch lag window). Product shells keyed for lines that left
  // the cart are inert: display derives from confirmed lines only.
  async function hydrateMissing(snapshot: CartSnapshot): Promise<void> {
    const generation = generationRef.current;
    const linkRun = linkRunRef.current;
    const live = (): boolean =>
      linkRunRef.current === linkRun && generationRef.current === generation;
    latestSnapshotRef.current = snapshot;
    for (const line of snapshot.lines) {
      pendingHydrationRef.current.add(line.item.productId.toLowerCase());
    }
    if (hydratingRef.current) return;
    hydratingRef.current = true;
    try {
      while (pendingHydrationRef.current.size > 0) {
        if (!live()) return;
        const universe = latestSnapshotRef.current?.lines ?? [];
        const known = stateRef.current.products;
        const missing = universe.filter(
          ({ item }) =>
            pendingHydrationRef.current.has(item.productId.toLowerCase()) &&
            needsCartProduct(item, known[cartLineIdentity(item)])
        );
        pendingHydrationRef.current.clear();
        if (!missing.length) return;
        const items = missing.map((line) => line.item);
        const requested = new Set(items.map((item) => cartLineIdentity(item)));
        const merchantId = optionsRef.current.merchantId;
        const [products, photos] = await Promise.all([
          fetchSharedCartProducts(
            [...new Set(items.map((item) => item.productId.toLowerCase()))],
            merchantId
          ),
          fetchCartVariantPhotos(items),
        ]);
        if (!live()) return;
        await fillCartGalleries(products, photos, items, merchantId);
        if (!live()) return;
        const keyed: Record<string, Product> = {};
        for (const { item } of latestSnapshotRef.current?.lines ?? []) {
          const key = cartLineIdentity(item);
          const product = products.get(item.productId.toLowerCase());
          // A different colour may have arrived while this batch was in flight.
          if (product && requested.has(key)) {
            keyed[key] = cartProductForLine(
              item,
              product,
              photos,
              stateRef.current.products[key]
            );
          }
        }
        if (Object.keys(keyed).length > 0) {
          dispatch({
            generation,
            products: keyed,
            type: 'products/hydrated',
          });
        }
      }
    } finally {
      hydratingRef.current = false;
    }
  }

  async function refreshNow(force = false): Promise<void> {
    const generation = generationRef.current;
    if (!enabled || (!force && document.hidden)) return;
    // Adoption owns the first fetch: a foreground refresh racing a
    // deferred adopt would double-fetch and dispatch a bare poll
    // snapshot before the link (import, hydration, send-ready) runs.
    if (adoptOutcomeRef.current === 'unknown') return;
    if (
      !force &&
      stateRef.current.cartId === null &&
      shouldSkipEmptyGuestCartFetch({
        merchantId: optionsRef.current.merchantId,
        merchantSlug: optionsRef.current.merchantSlug,
        cachedCount: stateRef.current.display.length,
      })
    ) {
      return;
    }
    if (!force && Date.now() - lastFetchRef.current < FETCH_COALESCE_MS) return;
    // Claim the coalescing window before the read starts. Returning to a
    // tab fires visibilitychange and focus together; marking the window
    // only on completion let both through, and each read holds the cart
    // request lock, delaying the shopper's next edit by a round trip.
    const previousFetch = lastFetchRef.current;
    const claimedAt = Date.now();
    if (!force) lastFetchRef.current = claimedAt;
    const result = await fetchSharedCartSnapshot(
      undefined,
      optionsRef.current.merchantSlug
    );
    if (generationRef.current !== generation || !result.ok) {
      // Give the window back so a failed read never suppresses the retry.
      if (!force && lastFetchRef.current === claimedAt)
        lastFetchRef.current = previousFetch;
      return;
    }
    const snapshot =
      stateRef.current.queue.length === 0
        ? await reconcilePersistedWebSantaRecoveries(
            optionsRef.current.merchantSlug,
            result.snapshot,
            () => generationRef.current === generation,
            context.cookieEpochRef?.current?.value
          )
        : result.snapshot;
    if (generationRef.current !== generation) return;
    lastFetchRef.current = Date.now();
    if (!isTerminalCart(snapshot)) {
      writeCartSessionHint(
        optionsRef.current.merchantId,
        snapshot.lines.length > 0 ? '1' : '0'
      );
    }
    dispatch({
      generation,
      snapshot,
      type: 'snapshot/polled',
    });
    void hydrateMissing(snapshot);
  }
  return { hydrateMissing, refreshNow };
}
