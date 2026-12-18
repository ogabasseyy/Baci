'use client';

import { useRef, useState } from 'react';
import type { CriticalCartProduct } from './critical-cart-product';
import { buildCriticalInitialVariantIntent } from './critical-commerce-initial-intent';
import { buildCriticalQuerySyncKey } from './critical-commerce-query-sync-key';
import {
  type InitialCriticalVariantSelection,
  pickInitialSelectedAttributes,
} from './critical-commerce-selection';
import type { OgabasseyPdpCriticalQuerySelectionSync } from './critical-commerce-state-context.client';
import { resolveCriticalDefaultAndDisplaySelection } from './resolve-critical-default-and-display-selection';

type CartProductVariants = NonNullable<CriticalCartProduct['variants']>;

interface ResolveCriticalVariantSelectionStateOptions {
  renderableVariantAxes: string[];
  requiredVariantAxes: string[];
  selection: InitialCriticalVariantSelection | undefined;
  selectionCartProduct: CriticalCartProduct;
  variantAxisOptions: Record<string, string[]>;
  variants: CartProductVariants;
}

// Reuse the immutable selection across cart and URL hydration. Keep one
// snapshot per product, invalidated by changes in any of its inputs.
const snapshots = new WeakMap<CriticalCartProduct, {
  input: ResolveCriticalVariantSelectionStateOptions;
  state: ReturnType<typeof buildSelectionSnapshot>;
}>();

function resolveCriticalVariantSelectionState(
  input: ResolveCriticalVariantSelectionStateOptions
) {
  const cached = snapshots.get(input.selectionCartProduct);
  if (
    cached &&
    cached.input.selection === input.selection &&
    cached.input.renderableVariantAxes === input.renderableVariantAxes &&
    cached.input.requiredVariantAxes === input.requiredVariantAxes &&
    cached.input.variants === input.variants &&
    cached.input.variantAxisOptions === input.variantAxisOptions
  ) {
    return cached.state;
  }

  const state = buildSelectionSnapshot(input);
  snapshots.set(input.selectionCartProduct, { input, state });
  return state;
}

function buildSelectionSnapshot({
  renderableVariantAxes,
  requiredVariantAxes,
  selection,
  selectionCartProduct,
  variantAxisOptions,
  variants,
}: ResolveCriticalVariantSelectionStateOptions) {
  const intent = buildCriticalInitialVariantIntent({
    attributes: selection?.attributes,
    condition: selection?.condition,
    requiredAxes: [...requiredVariantAxes, ...renderableVariantAxes],
  });
  const { defaultVariantSelection, initialDisplayVariantSelection } =
    resolveCriticalDefaultAndDisplaySelection({
      explicitVariantCondition: intent.explicitCondition,
      initialResolverAttributes: intent.resolverAttributes,
      initialVariantSelection: selection,
      selectionCartProduct,
      variants,
    });

  return {
    defaultVariantSelection,
    explicitSelectedAxes: intent.explicitSelectedAxes,
    selectedAttributes: pickInitialSelectedAttributes({
      explicitAttributes: intent.selectedAttributes,
      fallbackAxisOptions: variantAxisOptions,
      renderableVariantAxes,
      selection: initialDisplayVariantSelection,
    }),
    selectedVariantId: selection?.variantId,
  };
}

interface UseCriticalCommerceQuerySyncOptions {
  awaitingQuerySelectionSync?: boolean;
  initialOfferId?: string | null;
  initialVariantSelection?: InitialCriticalVariantSelection;
  renderableVariantAxes: string[];
  requiredVariantAxes: string[];
  routeOfferMissing: boolean;
  selectionCartProduct: CriticalCartProduct;
  variantAxisOptions: Record<string, string[]>;
  variants: CartProductVariants;
}

/**
 * Manages critical PDP variant selection state and reconciles streamed URL
 * query updates against prior shopper interactions.
 */
export function useCriticalCommerceQuerySync({
  awaitingQuerySelectionSync = false,
  initialOfferId,
  initialVariantSelection,
  renderableVariantAxes,
  requiredVariantAxes,
  routeOfferMissing,
  selectionCartProduct,
  variantAxisOptions,
  variants,
}: UseCriticalCommerceQuerySyncOptions) {
  const initialSelectionState = resolveCriticalVariantSelectionState({
    renderableVariantAxes,
    requiredVariantAxes,
    selection: initialVariantSelection,
    selectionCartProduct,
    variantAxisOptions,
    variants,
  });

  const [selectedAttributes, setSelectedAttributes] = useState<
    Record<string, string>
  >(() => initialSelectionState.selectedAttributes);
  const [selectedVariantId, setSelectedVariantId] = useState<
    string | undefined
  >(initialSelectionState.selectedVariantId);
  const [explicitSelectedAxes, setExplicitSelectedAxes] = useState<string[]>(
    () => initialSelectionState.explicitSelectedAxes
  );
  const [queryRouteOfferOverride, setQueryRouteOfferOverride] = useState<{
    initialOfferId?: string | null;
    routeOfferMissing?: boolean;
  } | null>(null);
  const [hasSyncedCurrentQuerySelection, setHasSyncedCurrentQuerySelection] =
    useState(!awaitingQuerySelectionSync);
  const isQuerySelectionPending =
    awaitingQuerySelectionSync && !hasSyncedCurrentQuerySelection;
  const hasUserInteractedRef = useRef(false);
  const hasSyncedQuerySelectionRef = useRef(false);
  const lastReceivedSyncKeyRef = useRef<string | null>(null);

  const effectiveOfferId =
    queryRouteOfferOverride?.initialOfferId !== undefined
      ? queryRouteOfferOverride.initialOfferId
      : initialOfferId;
  const effectiveRouteOfferMissing =
    queryRouteOfferOverride?.routeOfferMissing ?? routeOfferMissing;

  function applySelectionSnapshot(selection: InitialCriticalVariantSelection | undefined) {
    const nextState = resolveCriticalVariantSelectionState({
      renderableVariantAxes,
      requiredVariantAxes,
      selection,
      selectionCartProduct,
      variantAxisOptions,
      variants,
    });
    setSelectedVariantId(nextState.selectedVariantId);
    setExplicitSelectedAxes(nextState.explicitSelectedAxes);
    setSelectedAttributes(nextState.selectedAttributes);
  }

  function applyUserAttributeSelection(
    nextSelection: Record<string, string>,
    addedAxes: string[]
  ) {
    hasUserInteractedRef.current = true;
    setSelectedVariantId(undefined);
    setExplicitSelectedAxes((current) => {
      const nextAxes = new Set(current);
      for (const axis of addedAxes) {
        nextAxes.add(axis);
      }
      return [...nextAxes];
    });
    setSelectedAttributes(nextSelection);
  }

  function handleQuerySelectionSync(
    nextSelection: OgabasseyPdpCriticalQuerySelectionSync
  ) {
    if (nextSelection.pending) {
      setHasSyncedCurrentQuerySelection(false);
      return;
    }

    setHasSyncedCurrentQuerySelection(true);
    const incomingSyncKey = buildCriticalQuerySyncKey(nextSelection);
    const previousSyncKey = lastReceivedSyncKeyRef.current;
    const isNewQueryNavigation =
      previousSyncKey !== null && previousSyncKey !== incomingSyncKey;
    lastReceivedSyncKeyRef.current = incomingSyncKey;

    if (nextSelection.canonicalReset) {
      if (!hasSyncedQuerySelectionRef.current) {
        return;
      }

      hasSyncedQuerySelectionRef.current = false;
      hasUserInteractedRef.current = false;
      setQueryRouteOfferOverride(null);
      applySelectionSnapshot(
        nextSelection.initialVariantSelection ?? initialVariantSelection
      );
      return;
    }

    if (isNewQueryNavigation) {
      // Only guard against a late initial sync for the current navigation;
      // a fresh query navigation supersedes prior attribute clicks.
      hasUserInteractedRef.current = false;
    }

    const shouldPreserveUserSelection = hasUserInteractedRef.current;

    hasSyncedQuerySelectionRef.current = true;
    setQueryRouteOfferOverride((current) => {
      if (
        current?.initialOfferId === nextSelection.initialOfferId &&
        current?.routeOfferMissing === nextSelection.routeOfferMissing
      ) {
        return current;
      }

      return {
        initialOfferId: nextSelection.initialOfferId,
        routeOfferMissing: nextSelection.routeOfferMissing,
      };
    });

    if (
      !shouldPreserveUserSelection &&
      (nextSelection.initialVariantSelection || isNewQueryNavigation)
    ) {
      applySelectionSnapshot(
        nextSelection.initialVariantSelection ?? initialVariantSelection
      );
    }
  }

  return {
    applyUserAttributeSelection,
    defaultVariantSelection: initialSelectionState.defaultVariantSelection,
    effectiveOfferId,
    effectiveRouteOfferMissing,
    explicitSelectedAxes,
    handleQuerySelectionSync,
    isQuerySelectionPending,
    selectedAttributes,
    selectedVariantId,
  };
}
