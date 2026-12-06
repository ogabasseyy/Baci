'use client';

import type React from 'react';
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  createCommittedSnapshotStore,
  type CommittedSnapshotStore,
} from '@/lib/committed-snapshot-store';
import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';
import type { Product } from '../types';
import { readSavedItemsFromStorage } from './read-saved-items-storage';
import {
  type PendingSavedAction,
  reconcilePendingSavedActions,
  SAVED_STORAGE_KEY,
  SERVER_SAVED_CONTEXT_FALLBACK,
  type ToastState,
  toggleSavedListItem,
  type V2SavedContextType,
  warnMissingSavedProvider,
  warnSavedStorageUnavailable,
  writeSavedItemsToStorage,
} from './v2-saved-storage-helpers';

const V2SavedContext = createContext<
  CommittedSnapshotStore<V2SavedContextType> | undefined
>(undefined);
const STORAGE_HYDRATION_TIMEOUT_MS = 1200;

export const useV2Saved = () => {
  const store = use(V2SavedContext);
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? subscribeToMissingSaved,
    store?.getSnapshot ?? getSavedFallback,
    store?.getServerSnapshot ?? getSavedFallback
  );
  if (!store) {
    if (typeof window !== 'undefined') {
      warnMissingSavedProvider();
    }
  }
  return snapshot;
};

const getSavedFallback = () => SERVER_SAVED_CONTEXT_FALLBACK;
const subscribeToMissingSaved = () => () => undefined;

export const V2SavedProvider: React.FC<{
  children: React.ReactNode;
  enabled?: boolean;
}> = ({ children, enabled = true }) => {
  const [savedItems, setSavedItems] = useState<Product[]>([]);
  const [hasHydratedStorage, setHasHydratedStorage] = useState(false);
  const [toastState, setToastState] = useState<ToastState>({
    show: false,
    message: '',
    type: 'add',
  });
  const hasHydratedStorageRef = useRef(false);
  const pendingActionsRef = useRef<PendingSavedAction[]>([]);
  const unhydratedItemsRef = useRef<Product[]>([]);

  const hydrateSavedItems = () => {
    if (
      !enabled ||
      typeof window === 'undefined' ||
      hasHydratedStorageRef.current
    ) {
      return null;
    }

    const storedItems = readSavedItemsFromStorage(
      SAVED_STORAGE_KEY,
      warnSavedStorageUnavailable
    );
    const pendingActions = pendingActionsRef.current;
    pendingActionsRef.current = [];
    unhydratedItemsRef.current = [];
    const nextSavedItems =
      pendingActions.length > 0
        ? reconcilePendingSavedActions(storedItems, pendingActions)
        : storedItems;

    hasHydratedStorageRef.current = true;
    setHasHydratedStorage(true);
    setSavedItems(nextSavedItems);
    return nextSavedItems;
  };

  useEffect(() => {
    if (
      !enabled ||
      typeof window === 'undefined' ||
      hasHydratedStorageRef.current
    ) {
      return undefined;
    }

    if (pendingActionsRef.current.length > 0) {
      return runWhenPageActivated(() => {
        hydrateSavedItems();
      });
    }

    let cancelActivationGate: (() => void) | undefined;
    const activate = () => {
      detach();
      // A speculatively prerendered PDP runs this provider in a hidden tab;
      // hydrating here reads and then writes back `ogabassey_v2_saved` in the
      // shared localStorage, so a discarded prerender holding a stale snapshot
      // could clobber the real saved-list. Defer the storage read/write until
      // the page is actually presented (synchronous outside prerender).
      cancelActivationGate?.();
      cancelActivationGate = runWhenPageActivated(() => {
        hydrateSavedItems();
      });
    };

    const detach = () => {
      window.removeEventListener('pointerdown', activate);
      window.removeEventListener('keydown', activate);
      window.removeEventListener('scroll', activate);
    };

    window.addEventListener('pointerdown', activate, {
      once: true,
      passive: true,
    });
    window.addEventListener('keydown', activate, { once: true });
    window.addEventListener('scroll', activate, {
      once: true,
      passive: true,
    });

    const idleCallbackId =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(activate, {
            timeout: STORAGE_HYDRATION_TIMEOUT_MS,
          })
        : undefined;
    const timeoutId = window.setTimeout(activate, STORAGE_HYDRATION_TIMEOUT_MS);

    return () => {
      detach();
      cancelActivationGate?.();
      window.clearTimeout(timeoutId);
      if (idleCallbackId !== undefined) {
        window.cancelIdleCallback?.(idleCallbackId);
      }
    };
  }, [enabled]);

  useEffect(() => {
    if (enabled && typeof window !== 'undefined' && hasHydratedStorage) {
      writeSavedItemsToStorage(savedItems);
    }
  }, [enabled, hasHydratedStorage, savedItems]);

  const toggleSaved = (product: Product) => {
    const hydratedSavedItems = hydrateSavedItems();

    if (!enabled && !hasHydratedStorageRef.current) {
      const { action, nextList } = toggleSavedListItem(
        unhydratedItemsRef.current,
        product
      );
      unhydratedItemsRef.current = nextList;
      pendingActionsRef.current.push({ action, product });
      setSavedItems(nextList);
      setToastState({
        show: true,
        message:
          action === 'add' ? 'Added to Saved Items' : 'Removed from Saved',
        type: action,
      });
      return;
    }

    setSavedItems((prev) => {
      // First interaction may synchronously hydrate storage and enqueue that
      // state update in the same React batch; prefer the freshly-read storage
      // snapshot, otherwise use the already-hydrated state.
      const source = hydratedSavedItems ?? prev;
      const { action, nextList } = toggleSavedListItem(source, product);
      setToastState({
        show: true,
        message:
          action === 'add' ? 'Added to Saved Items' : 'Removed from Saved',
        type: action,
      });
      return nextList;
    });
  };

  const isSaved = (productId: number | string) => {
    return savedItems.some((p) => String(p.id) === String(productId));
  };

  const dismissToast = () => {
    setToastState((prev) => ({ ...prev, show: false }));
  };

  const value = {
    isHydrated: hasHydratedStorage,
    savedItems,
    toggleSaved,
    isSaved,
    toastState,
    dismissToast,
  };
  const [store] = useState(() => createCommittedSnapshotStore(value));
  useLayoutEffect(() => store.publish(value));

  return (
    <V2SavedContext.Provider value={store}>{children}</V2SavedContext.Provider>
  );
};
