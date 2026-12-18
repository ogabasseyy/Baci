import type { Product } from '../types';

function hasRequiredStoredString(
  value: Record<string, unknown>,
  key: 'image' | 'name' | 'price'
) {
  const fieldValue = value[key];
  return typeof fieldValue === 'string' && fieldValue.trim().length > 0;
}

function isStoredSavedProduct(value: unknown): value is Product {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const product = value as Record<string, unknown>;
  const hasValidId =
    (typeof product.id === 'string' && product.id.trim().length > 0) ||
    typeof product.id === 'number';

  return (
    hasValidId &&
    hasRequiredStoredString(product, 'name') &&
    hasRequiredStoredString(product, 'price') &&
    hasRequiredStoredString(product, 'image') &&
    (product.description === undefined ||
      typeof product.description === 'string')
  );
}

function warnInvalidSavedStorageData() {
  console.warn('Saved items storage returned invalid data');
}

/**
 * Reads and validates persisted saved-items entries from `localStorage`.
 */
export function readSavedItemsFromStorage(
  storageKey: string,
  onStorageError: (error: unknown) => void
): Product[] {
  let stored: string | null = null;

  try {
    stored = window.localStorage.getItem(storageKey);
  } catch (error) {
    onStorageError(error);
    return [];
  }

  if (!stored) {
    return [];
  }

  try {
    const parsedSavedItems: unknown = JSON.parse(stored);

    if (Array.isArray(parsedSavedItems)) {
      const validSavedItems = parsedSavedItems.filter(isStoredSavedProduct);

      if (validSavedItems.length !== parsedSavedItems.length) {
        warnInvalidSavedStorageData();
      }

      return validSavedItems;
    }

    warnInvalidSavedStorageData();
    return [];
  } catch (error) {
    console.error('Failed to parse saved items', error);
    return [];
  }
}
