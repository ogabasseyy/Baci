import type { Product } from '../types';

export interface ToastState {
  show: boolean;
  message: string;
  type: 'add' | 'remove';
}

export interface PendingSavedAction {
  action: 'add' | 'remove';
  product: Product;
}

export interface V2SavedContextType {
  isHydrated: boolean;
  savedItems: Product[];
  toggleSaved: (product: Product) => void;
  isSaved: (productId: number | string) => boolean;
  toastState: ToastState;
  dismissToast: () => void;
}

export const SAVED_STORAGE_KEY = 'ogabassey_v2_saved';

export const SERVER_SAVED_CONTEXT_FALLBACK: V2SavedContextType = {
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

let hasWarnedMissingSavedProvider = false;

export function warnSavedStorageUnavailable(error: unknown) {
  console.warn('Saved items storage is unavailable', error);
}

export function warnMissingSavedProvider() {
  if (hasWarnedMissingSavedProvider) {
    return;
  }

  hasWarnedMissingSavedProvider = true;
  console.warn('V2SavedProvider is missing; using inert saved-items fallback');
}

export function writeSavedItemsToStorage(savedItems: Product[]) {
  try {
    window.localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedItems));
  } catch (error) {
    warnSavedStorageUnavailable(error);
  }
}

export function toggleSavedListItem(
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

export function reconcilePendingSavedActions(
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
