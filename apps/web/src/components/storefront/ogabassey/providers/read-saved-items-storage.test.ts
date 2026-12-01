import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSavedItemsFromStorage } from './read-saved-items-storage';

const validProduct = {
  id: 'prod-1',
  name: 'Phone',
  price: '₦100,000',
  image: '/phone.jpg',
  description: '',
};

describe('readSavedItemsFromStorage', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('filters invalid items while preserving valid saved entries', () => {
    localStorage.setItem(
      'ogabassey_v2_saved',
      JSON.stringify([validProduct, { id: 'bad' }])
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(readSavedItemsFromStorage('ogabassey_v2_saved', vi.fn())).toEqual([
      validProduct,
    ]);
    expect(warnSpy).toHaveBeenCalledWith(
      'Saved items storage returned invalid data'
    );
  });

  it('preserves valid saved entries without a description field', () => {
    const minimalProduct = {
      id: 'prod-2',
      name: 'Tablet',
      price: '₦200,000',
      image: '/tablet.jpg',
    };
    localStorage.setItem(
      'ogabassey_v2_saved',
      JSON.stringify([minimalProduct])
    );

    expect(readSavedItemsFromStorage('ogabassey_v2_saved', vi.fn())).toEqual([
      minimalProduct,
    ]);
  });

  it('delegates storage access errors without throwing', () => {
    const onError = vi.fn();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    expect(readSavedItemsFromStorage('ogabassey_v2_saved', onError)).toEqual(
      []
    );
    expect(onError).toHaveBeenCalledOnce();
  });
});
