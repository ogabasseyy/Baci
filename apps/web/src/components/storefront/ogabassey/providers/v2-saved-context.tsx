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

interface ToastState {
  show: boolean;
  message: string;
  type: 'add' | 'remove';
}

interface PendingSavedAction {
  action: 'add' | 'remove';
  product: Product;
}

interface V2SavedContextType {
  isHydrated: boolean;
  savedItems: Product[];
  toggleSaved: (product: Product) => void;
  isSaved: (productId: number | string) => boolean;
  toastState: ToastState;
  dismissToast: () => void;
}

const V2SavedContext = createContext<
  CommittedSnapshotStore<V2SavedContextType> | undefined
>(undefined);
const SAVED_STORAGE_KEY = 'ogabassey_v2_saved';
const STORAGE_HYDRATION_TIMEOUT_MS = 1200;
let hasWarnedMissingSavedProvider = false;

const SERVER_SAVED_CONTEXT_FALLBACK: V2SavedContextType = {
  isHydrated: false,
  savedItems: [],
  toggleSaved: () => undefined,
  isSaved: () => false,
  toastState: {
    show: false,
    message: '',
    type: 'add',
  },
  dismissToast: () => undefined,
};

function warnSavedStorageUnavailable(error: unknown) {
  console.warn('Saved items storage is unavailable', error);
}

function warnMissingSavedProvider() {
  if (hasWarnedMissingSavedProvider) {
    return;
  }

  hasWarnedMissingSavedProvider = true;
  console.warn('V2SavedProvider is missing; using inert saved-items fallback');
}

function writeSavedItemsToStorage(savedItems: Product[]) {
  try {
    window.localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedItems));
  } catch (error) {
    warnSavedStorageUnavailable(error);
  }
}

function toggleSavedListItem(
  list: readonly Product[],
  product: Product
): { action: 'add' | 'remove'; nextList: Product[] } {
  const exists = list.some((item) => String(item.id) === String(product.id));
  if (exists) {
    return {
      action: 'remove',
      nextList: list.filter((item) => String(item.id) !== String(product.id)),
    };
  }

  return { action: 'add', nextList: [...list, product] };
}

function reconcilePendingSavedActions(
  storedItems: Product[],
  pendingActions: readonly PendingSavedAction[]
): Product[] {
  let nextItems = storedItems;

  for (const pending of pendingActions) {
    const exists = nextItems.some(
      (item) => String(item.id) === String(pending.product.id)
    );
    if (pending.action === 'add' && !exists) {
      nextItems = [...nextItems, pending.product];
    } else if (pending.action === 'remove' && exists) {
      nextItems = nextItems.filter(
        (item) => String(item.id) !== String(pending.product.id)
      );
    }
  }

  return nextItems;
}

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
