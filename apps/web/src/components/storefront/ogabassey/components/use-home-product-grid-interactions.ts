'use client';

import type React from 'react';
import { startTransition, useEffect, useState } from 'react';
import { useDeferredActivation } from './deferred-shell-feature';
import {
  loadDefaultInteractionBindingsModule,
  loadDefaultInteractiveCardModule,
  type ProductGridInteractionBindingsModule,
  type ProductGridItemModule,
} from './home-product-grid-interaction-loaders';
import { useActivationFocusRestore } from './use-activation-focus-restore';

interface UseHomeProductGridInteractionsOptions {
  gridRef: React.RefObject<HTMLElement | null>;
  loadInteractionBindings?: () => Promise<ProductGridInteractionBindingsModule>;
  loadInteractiveCard?: () => Promise<ProductGridItemModule>;
}

export function useHomeProductGridInteractions({
  gridRef,
  loadInteractionBindings,
  loadInteractiveCard,
}: UseHomeProductGridInteractionsOptions) {
  const [InteractionBindings, setInteractionBindings] = useState<
    ProductGridInteractionBindingsModule['ProductGridInteractionBindings'] | null
  >(null);
  const [InteractiveCard, setInteractiveCard] = useState<
    ProductGridItemModule['ProductGridItem'] | null
  >(null);

  // Grid-scoped focusin activation can swap the subtree out from under a
  // keyboard user's focused element — capture before the swap, restore after.
  const { capture: captureFocusBeforeSwap } = useActivationFocusRestore(
    gridRef,
    Boolean(InteractionBindings && InteractiveCard)
  );

  // Scope activation to fine-pointer/keyboard activity inside the grid itself
  // so touch scrolling or tapping a card on mobile web keeps the clean card
  // without swapping in desktop overlay buttons mid-tap.
  const interactionsActivated = useDeferredActivation({
    timeoutMs: 0,
    activateOnIdle: false,
    deferInteractionActivationUntilNextPaint: true,
    ignoreTouchInteraction: true,
    interactionTargetRef: gridRef,
  });

  useEffect(() => {
    if (!interactionsActivated || (InteractionBindings && InteractiveCard)) {
      return;
    }

    let cancelled = false;
    const resolveBindingsModule = InteractionBindings
      ? Promise.resolve({ ProductGridInteractionBindings: InteractionBindings })
      : (loadInteractionBindings ?? loadDefaultInteractionBindingsModule)();
    const resolveInteractiveCardModule = InteractiveCard
      ? Promise.resolve({ ProductGridItem: InteractiveCard })
      : (loadInteractiveCard ?? loadDefaultInteractiveCardModule)();

    void Promise.all([resolveBindingsModule, resolveInteractiveCardModule]).then(
      ([bindingsModule, interactiveCardModule]) => {
        if (cancelled) return;
        captureFocusBeforeSwap();
        startTransition(() => {
          setInteractionBindings(
            () => bindingsModule.ProductGridInteractionBindings
          );
          setInteractiveCard(() => interactiveCardModule.ProductGridItem);
        });
      }
    );

    return () => {
      cancelled = true;
    };
  }, [
    InteractiveCard,
    InteractionBindings,
    interactionsActivated,
    loadInteractionBindings,
    loadInteractiveCard,
  ]);

  return { InteractionBindings, InteractiveCard };
}
