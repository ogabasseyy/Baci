import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import {
  reconcilePendingSavedActions,
  SAVED_STORAGE_KEY,
  SERVER_SAVED_CONTEXT_FALLBACK,
  toggleSavedListItem,
  warnMissingSavedProvider,
  writeSavedItemsToStorage,
} from './v2-saved-storage-helpers';

const prodA = { id: 1, name: 'Phone A' } as Product;
const prodB = { id: '2', name: 'Phone B' } as Product;

describe('v2-saved-storage-helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('toggles items in and out of the saved list by stringified id', () => {
    const added = toggleSavedListItem([], prodA);
    expect(added).toEqual({ action: 'add', nextList: [prodA] });

    const removed = toggleSavedListItem([{ id: '1' } as Product], prodA);
    expect(removed).toEqual({ action: 'remove', nextList: [] });
  });

  it('reconciles pending add and remove actions over stored items', () => {
    const result = reconcilePendingSavedActions(
      [prodA],
      [
        { action: 'add', product: prodB },
        { action: 'remove', product: prodA },
      ]
    );
    expect(result).toEqual([prodB]);
  });

  it('writes saved items to localStorage and warns safely on storage errors', () => {
    writeSavedItemsToStorage([prodA]);
    expect(window.localStorage.getItem(SAVED_STORAGE_KEY)).toBe(
      JSON.stringify([prodA])
    );

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    writeSavedItemsToStorage([prodA]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('exposes an inert server fallback and warns once when provider is missing', () => {
    expect(SERVER_SAVED_CONTEXT_FALLBACK.isSaved('1')).toBe(false);
    expect(SERVER_SAVED_CONTEXT_FALLBACK.toggleSaved(prodA)).toBeUndefined();
    expect(SERVER_SAVED_CONTEXT_FALLBACK.dismissToast()).toBeUndefined();

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warnMissingSavedProvider();
    warnMissingSavedProvider();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
