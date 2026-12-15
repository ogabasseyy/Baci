'use client';

import { useRef, useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import { applyCartPeerPreview } from './cart-peer-preview';
import { createDeferredCartProvisioning } from './deferred-cart-provisioning';
import type { PendingCartAdds } from './plan-variant-add';
import { resolveSantaMerchantCurrency } from './santa-offer-add';
import { createCartActions } from './shared-cart-actions';
import type { ExperienceCartHostPort } from './shared-cart-experience-runtime';
import {
  type EnsureCartResult,
  noop,
  type UseSharedCartOptions,
  type UseSharedCartResult,
} from './shared-cart-hook-support';
import { isTerminalCart } from './shared-cart-queue';
import { createCartRecovery } from './shared-cart-recovery';
import { deriveSyncStatus } from './shared-cart-reducer';
import { createCartSnapshotActions } from './shared-cart-snapshots';
import { useCartLinkLifecycle } from './use-cart-link-lifecycle';
import { useCartPeerPreview } from './use-cart-peer-preview';
import { useCartSendQueue } from './use-cart-send-queue';
import { useCartSubscription } from './use-cart-subscription';
import { useSharedCartRuntime } from './use-shared-cart-runtime';
import { useVerifiedCartRecovery } from './use-verified-cart-recovery';

export type {
  UseSharedCartOptions,
  UseSharedCartResult,
} from './shared-cart-hook-support';

function createLazyExperiencePortForCart(
  runtime: ReturnType<typeof useSharedCartRuntime>
): ExperienceCartHostPort {
  const loadPort = () =>
    import('./shared-cart-experience-runtime').then(
      ({ createExperiencePortForCart }) => createExperiencePortForCart(runtime)
    );

  return {
    submit: async (input, operationId) =>
      (await loadPort()).submit(input, operationId),
    reconcile: async (operationId) => (await loadPort()).reconcile(operationId),
    withAdmission: (admit, rebind, sameShopper, refreshAdmission) => {
      const loadScoped = () =>
        loadPort().then((port) =>
          port.withAdmission(admit, rebind, sameShopper, refreshAdmission)
        );
      return {
        submit: async (input, operationId) =>
          (await loadScoped()).submit(input, operationId),
        reconcile: async (operationId) =>
          (await loadScoped()).reconcile(operationId),
      };
    },
    readPublic: async (currency) => (await loadPort()).readPublic(currency),
  };
}
export function useSharedCart(
  options: UseSharedCartOptions
): UseSharedCartResult {
  const merchantCurrency = resolveSantaMerchantCurrency(
    useMerchantSafe()?.merchant,
    options.merchantSlug
  );
  const runtime = useSharedCartRuntime(options);
  const { state, enabled, bindingPending, hydrated } = runtime;
  const snapshots = createCartSnapshotActions(runtime);
  const connected = useCartSubscription({
    enabled:
      runtime.enabled &&
      !runtime.bindingPending &&
      runtime.realtimeEnabled &&
      runtime.surfaceActive,
    merchantId: runtime.merchantId,
    merchantSlug: runtime.merchantSlug,
    cartId: state.cartId,
    version: state.confirmed?.version ?? 0,
    generation: runtime.sessionGeneration,
    onRefresh: () => snapshots.refreshNow(true),
    isOwnOperation: (operationId) =>
      runtime.stateRef.current.queue.some(
        (entry) =>
          entry.operationId === operationId && entry.state === 'sending'
      ),
  });
  // A sibling tab's edit shows here at once; this tab's own authorized
  // refetch still replaces it. Until then the cart reports 'pending', so
  // checkout and other consumers wait for the server copy as they do for
  // this tab's own unsaved edits.
  const peerLines = useCartPeerPreview(runtime);
  const visible = peerLines
    ? applyCartPeerPreview(state.display, peerLines)
    : state.display;
  const ownSyncStatus = deriveSyncStatus(state);
  const syncStatus =
    peerLines && ownSyncStatus === 'synced' ? 'pending' : ownSyncStatus;
  const ensureCartFlightRef = useRef<{
    generation: number;
    merchantId: string;
    merchantSlug: string | null;
    promise: Promise<EnsureCartResult>;
  } | null>(null);
  const provisioning = createDeferredCartProvisioning({
    ...runtime,
    ...snapshots,
    ensureCartFlightRef,
  });
  useCartLinkLifecycle({
    ...runtime,
    ...snapshots,
    ensureCart: provisioning.ensureCart,
    realtimeConnected: runtime.realtimeConnected || connected,
  });
  const restoring = useVerifiedCartRecovery(runtime, snapshots.refreshNow);
  useCartSendQueue({ ...runtime, ...snapshots, ...provisioning });
  // Actions always work from this tab's own state. A sibling's preview is
  // a display hint only: commands and capacity checks built on it could be
  // rejected or reordered against the save it anticipates.
  const [pending] = useState<PendingCartAdds>(() => new WeakMap());
  const actions = createCartActions(runtime, merchantCurrency, pending);
  const recovery = createCartRecovery({
    ...runtime,
    ...snapshots,
    ...provisioning,
  });
  const {
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    repriceLine,
    toggleAssurance,
  } = actions;
  const {
    retryPendingSync,
    refreshSharedCart,
    retryImport,
    discardLegacyImport,
    resolveImportConflicts,
  } = recovery;

  const cartCount = visible.reduce(
    (sum, line) => sum + (Number.isFinite(line.quantity) ? line.quantity : 0),
    0
  );

  const cartTotal = visible.reduce((sum, item) => {
    // Mirror the server: a negotiated price counts only once accepted;
    // pending/rejected proposals total at catalog.
    const unitPrice =
      item.negotiatedPrice != null &&
      item.negotiationStatus !== 'pending' &&
      item.negotiationStatus !== 'rejected'
        ? item.negotiatedPrice
        : item.price;
    const quantity = Number.isFinite(item.quantity) ? item.quantity : 0;
    const itemTotal = unitPrice * quantity;
    // Mirror the server premium: rounded per line to whole cents,
    // not a fractional multiplier over the line total.
    const assurancePremium =
      item.hasAssurance === true
        ? Math.round(
            unitPrice *
              100 *
              quantity *
              (item.assuranceRate ?? DEFAULT_ASSURANCE_RATE)
          ) / 100
        : 0;
    return sum + itemTotal + assurancePremium;
  }, 0);

  if (!enabled || bindingPending) {
    return {
      addToCart: () => 0,
      cart: [],
      cartCount: 0,
      cartId: null,
      cartTotal: 0,
      clearCart: noop,
      importConflicts: [],
      importStatus: 'none',
      importWarnings: [],
      isHydrated: !bindingPending,
      isTerminal: false,
      removeFromCart: noop,
      repriceLine: noop,
      refreshSharedCart: async () => {
        // Disabled hook: nothing to refresh.
      },
      retryImport: noop,
      discardLegacyImport: noop,
      resolveImportConflicts: noop,
      retryPendingSync: noop,
      syncError: null,
      syncStatus: 'synced',
      toggleAssurance: noop,
      updateQuantity: noop,
      ensureCartSession: async () => null,
      version: null,
    };
  }

  return {
    experienceCommandPort: createLazyExperiencePortForCart(runtime),
    addToCart,
    cart: visible,
    cartCurrency: state.confirmed?.currency ?? merchantCurrency,
    ownCart: state.display,
    cartCount,
    cartId: state.cartId,
    cartTotal,
    clearCart,
    importConflicts: state.importConflicts,
    importStatus: state.importStatus,
    importWarnings: state.importWarnings,
    isHydrated: hydrated && !restoring,
    isTerminal: state.confirmed ? isTerminalCart(state.confirmed) : false,
    removeFromCart,
    repriceLine,
    refreshSharedCart,
    retryImport,
    discardLegacyImport,
    ensureCartSession: provisioning.ensureCart,
    resolveImportConflicts,
    retryPendingSync,
    syncError: state.syncError,
    syncStatus,
    toggleAssurance,
    updateQuantity,
    version: state.confirmed?.version ?? null,
  };
}
