import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { isCartDeviceRevocationPending } from './cart-device-session-markers';
import { getStorefrontCartStorageKey } from './cart-storage';
import { sameVariantImage } from './same-variant-image';
import { createCartActions } from './shared-cart-actions';
import type { SharedCartRuntime } from './use-shared-cart-runtime';
import { verifiedCartJournal } from './verified-cart-journal';

export function useVerifiedCartRecovery(
  runtime: SharedCartRuntime,
  refresh: (force: boolean) => Promise<void>
) {
  const {
    merchantId,
    merchantSlug,
    enabled,
    bindingPending,
    sessionGeneration,
    linkPhase,
    state,
    stateRef,
    generationRef,
  } = runtime;
  const recoveryActions = useEffectEvent((operationId: string) =>
    createCartActions(runtime, undefined, undefined, operationId)
  );
  const applied = useRef(false);
  const initialOperation = useRef<string | null | undefined>(undefined);
  const wake = useRef<number | null>(null);
  const [restoring, setRestoring] = useState(false);
  const ready =
    enabled &&
    !bindingPending &&
    linkPhase === 'ready' &&
    state.generation === sessionGeneration;
  // An unlinked empty tab has no realtime subscription yet. A sibling's
  // confirmed display-cache write is a wakeup only, never cart authority.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads committed cart refs.
  useEffect(() => {
    if (
      !enabled ||
      bindingPending ||
      state.confirmed?.lines.length ||
      state.queue.length
    ) {
      wake.current = null;
      return;
    }
    function signal() {
      wake.current = ready ? null : sessionGeneration;
      if (ready) void refresh(true);
    }
    if (ready && wake.current === sessionGeneration) signal();
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === getStorefrontCartStorageKey(merchantSlug) &&
        event.newValue &&
        event.newValue !== '[]'
      )
        signal();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [
    enabled,
    bindingPending,
    ready,
    merchantSlug,
    sessionGeneration,
    state.confirmed,
    state.queue.length,
  ]);
  useEffect(() => {
    const journal = verifiedCartJournal({ merchantId, merchantSlug });
    // Never recover an operation started by this live provider while adopting.
    if (enabled && !bindingPending && initialOperation.current === undefined)
      initialOperation.current = journal.read()?.operationId ?? null;
    if (
      !ready ||
      applied.current ||
      runtime.adoptOutcomeRef.current === 'unknown'
    ) {
      setRestoring(
        !ready &&
          enabled &&
          !bindingPending &&
          !applied.current &&
          Boolean(initialOperation.current)
      );
      return;
    }
    const item = journal.read();
    if (!item || item.operationId !== initialOperation.current) {
      applied.current = true;
      setRestoring(false);
      return;
    }
    if (
      state.queue.length ||
      state.display.length ||
      isCartDeviceRevocationPending(merchantSlug)
    ) {
      applied.current = true;
      setRestoring(false);
      if (!state.queue.length) journal.clear(item.operationId);
      return;
    }
    const cart = state.confirmed;
    if (
      (cart &&
        (cart.state !== 'active' ||
          cart.lines.length ||
          cart.merchantId !== merchantId)) ||
      (item.binding &&
        (item.binding.cartId !== cart?.cartId ||
          item.binding.version !== cart.version))
    ) {
      applied.current = true;
      setRestoring(false);
      journal.clear(item.operationId);
      return;
    }
    let cancelled = false;
    setRestoring(true);
    async function restore() {
      if (!item) return;
      const [
        { readDirectOptions },
        { directCartProduct },
        { toCartSelection },
      ] = await Promise.all([
        import(
          '@/components/storefront/ogabassey/components/chat/read-direct-options'
        ),
        import(
          '@/components/storefront/ogabassey/components/chat/direct-cart-product'
        ),
        import(
          '@/components/storefront/ogabassey/components/chat/direct-cart-selection'
        ),
      ]);
      if (
        cancelled ||
        generationRef.current !== sessionGeneration ||
        journal.read()?.operationId !== item.operationId
      )
        return;
      const options = await readDirectOptions(
        item.productId,
        item.slug,
        merchantId,
        cart?.currency ?? 'NGN'
      );
      const sku = options.find((option) => option.id === item.variantId);
      if (
        cancelled ||
        generationRef.current !== sessionGeneration ||
        journal.read()?.operationId !== item.operationId ||
        stateRef.current.confirmed !== cart ||
        stateRef.current.queue.length ||
        stateRef.current.display.length ||
        isCartDeviceRevocationPending(merchantSlug)
      )
        return;
      if (
        sku?.availability !== 'in_stock' ||
        sku.unverified ||
        sku.mediaIncomplete ||
        sku.condition !== item.condition ||
        sku.price !== item.price ||
        !sameVariantImage(sku.image ?? '/placeholder.svg', item.image) ||
        Object.keys(item.attributes).length !==
          Object.keys(sku.attributes).length ||
        Object.entries(item.attributes).some(
          ([k, v]) => sku.attributes[k] !== v
        )
      ) {
        journal.clear(item.operationId);
        return;
      }
      const product = directCartProduct(
        {
          id: item.productId,
          name: item.name,
          brand: null,
          category: null,
          description: null,
        },
        item.slug,
        sku
      );
      if (
        !recoveryActions(item.operationId).addToCart(
          product,
          1,
          toCartSelection(sku)
        )
      )
        journal.clear(item.operationId);
    }
    const timer = setTimeout(() => {
      cancelled = true;
      applied.current = true;
      setRestoring(false);
    }, 9000);
    void restore()
      .catch(() => {
        /* A failed public recheck cannot authorize an add. */
      })
      .finally(() => {
        clearTimeout(timer);
        if (!cancelled) {
          applied.current = true;
          setRestoring(false);
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    enabled,
    bindingPending,
    runtime.adoptOutcomeRef,
    ready,
    merchantId,
    merchantSlug,
    sessionGeneration,
    state.confirmed,
    state.display.length,
    state.queue.length,
    stateRef,
    generationRef,
  ]);
  return restoring;
}
