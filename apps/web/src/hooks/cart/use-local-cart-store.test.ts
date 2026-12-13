import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart/cart-types';
import { useLocalCartStore } from '@/hooks/cart/use-local-cart-store';

const mocks = vi.hoisted(() => ({
  getCartFromStorage: vi.fn(),
  getMerchantSlugFromStorage: vi.fn(),
  saveCartToStorage: vi.fn(),
  saveMerchantSlugToStorage: vi.fn(),
  validateStorefrontCart: vi.fn(),
  applyValidationResults: vi.fn(),
  createCartHash: vi.fn((cart: CartItem[]) =>
    cart.map((i) => `${i.cartItemId}:${i.price}:${i.quantity}`).join('|')
  ),
}));

vi.mock('@/hooks/cart/cart-persistence', () => ({
  getCartFromStorage: mocks.getCartFromStorage,
  getMerchantSlugFromStorage: mocks.getMerchantSlugFromStorage,
  saveCartToStorage: mocks.saveCartToStorage,
  saveMerchantSlugToStorage: mocks.saveMerchantSlugToStorage,
}));

vi.mock('@/hooks/cart/storefront-cart-validation', () => ({
  applyValidationResults: mocks.applyValidationResults,
  createCartHash: mocks.createCartHash,
  validateStorefrontCart: mocks.validateStorefrontCart,
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

type HookProps = Parameters<typeof useLocalCartStore>[0];
interface ValidationPayload {
  invalidProductIds?: string[];
  priceChanges?: Array<{ id: string; newPrice: number }>;
}

const makeItem = (id: string, price = 100) =>
  ({
    id,
    name: id,
    slug: id,
    price,
    stock: 10,
    images: [],
    cartItemId: id,
    quantity: 1,
  }) as unknown as CartItem;

const propsFor = (overrides: Partial<HookProps> = {}): HookProps => ({
  initialMerchantSlug: 'store-a',
  initialUserId: null,
  deferValidationUntilIdle: true,
  validationActivationTimeoutMs: 5000,
  ...overrides,
});

const setupHook = (overrides: Partial<HookProps> = {}) =>
  renderHook((props: HookProps) => useLocalCartStore(props), {
    initialProps: propsFor(overrides),
  });

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const setReadyState = (value: DocumentReadyState) =>
  Object.defineProperty(document, 'readyState', { configurable: true, value });
const readyStateDescriptor = Object.getOwnPropertyDescriptor(
  document,
  'readyState'
);

describe('useLocalCartStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMerchantSlugFromStorage.mockReturnValue(null);
    mocks.getCartFromStorage.mockReturnValue([]);
    mocks.validateStorefrontCart.mockResolvedValue({
      invalidProductIds: [],
      priceChanges: [],
    });
    mocks.applyValidationResults.mockImplementation(
      (cart: CartItem[], v: ValidationPayload) => {
        const invalid = new Set(v.invalidProductIds ?? []);
        const prices = new Map(
          (v.priceChanges ?? []).map((c) => [c.id, c.newPrice])
        );
        return cart
          .filter((i) => !invalid.has(i.id))
          .map((i) =>
            prices.has(i.id) ? { ...i, price: prices.get(i.id) as number } : i
          );
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    if (readyStateDescriptor) {
      Object.defineProperty(document, 'readyState', readyStateDescriptor);
    }
  });

  it('hydrates cart and fallback merchantSlug on mount and persists updates', async () => {
    const stored = makeItem('prod-1', 150);
    mocks.getMerchantSlugFromStorage.mockReturnValue('fallback-store');
    mocks.getCartFromStorage.mockReturnValue([stored]);

    const { result } = setupHook({
      initialMerchantSlug: null,
      initialUserId: 'user-1',
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(mocks.getCartFromStorage).toHaveBeenCalledWith(
      'fallback-store',
      'user-1'
    );
    expect(result.current.merchantSlug).toBe('fallback-store');
    expect(result.current.merchantSlugRef.current).toBe('fallback-store');
    expect(result.current.cart).toEqual([stored]);

    const added = makeItem('prod-2', 200);
    act(() => {
      expect(result.current.updateCart((prev) => [...prev, added])).toBe(true);
    });
    expect(result.current.cart).toEqual([stored, added]);
    expect(mocks.saveCartToStorage).toHaveBeenLastCalledWith(
      [stored, added],
      'fallback-store',
      'user-1'
    );
  });

  it('replaces the store on merchant or user prop switches and rejects stale callbacks', async () => {
    const [itemA, itemB, user2Item] = [
      makeItem('a', 100),
      makeItem('b', 200),
      makeItem('u2', 300),
    ];
    mocks.getCartFromStorage.mockImplementation(
      (slug: string | null, userId: string | null) => {
        if (slug === 'store-a' && userId === 'user-1') return [itemA];
        if (slug === 'store-b' && userId === 'user-1') return [itemB];
        if (slug === 'store-b' && userId === 'user-2') return [user2Item];
        return [];
      }
    );

    const { result, rerender } = setupHook({ initialUserId: 'user-1' });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    expect(result.current.cart).toEqual([itemA]);

    const staleUpdate = result.current.updateCart;
    const staleClear = result.current.clearCart;
    rerender(
      propsFor({ initialMerchantSlug: 'store-b', initialUserId: 'user-1' })
    );
    expect(result.current.merchantSlug).toBe('store-b');
    expect(result.current.cart).toEqual([itemB]);

    act(() => {
      expect(staleUpdate((prev) => [...prev, makeItem('rogue')])).toBe(false);
      staleClear();
    });
    expect(result.current.cart).toEqual([itemB]);
    expect(result.current.merchantSlug).toBe('store-b');
    expect(mocks.saveMerchantSlugToStorage).not.toHaveBeenCalledWith(null);

    const preUserUpdate = result.current.updateCart;
    rerender(
      propsFor({ initialMerchantSlug: 'store-b', initialUserId: 'user-2' })
    );
    expect(result.current.cart).toEqual([user2Item]);
    act(() => {
      expect(preUserUpdate(() => [])).toBe(false);
    });
    expect(result.current.cart).toEqual([user2Item]);
  });

  it('defers validation until pointerdown and applies ghost/price updates after debounce', async () => {
    vi.useFakeTimers();
    setReadyState('interactive');

    const ghostItem = makeItem('ghost-1', 100);
    const stalePriceItem = makeItem('price-1', 100);
    mocks.getCartFromStorage.mockReturnValue([ghostItem, stalePriceItem]);
    mocks.validateStorefrontCart.mockResolvedValue({
      invalidProductIds: ['ghost-1'],
      priceChanges: [{ id: 'price-1', oldPrice: 100, newPrice: 250 }],
    });

    const { result } = setupHook();
    await advance(1000);
    expect(result.current.isHydrated).toBe(true);
    expect(mocks.validateStorefrontCart).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    await advance(500);
    expect(mocks.validateStorefrontCart).toHaveBeenCalledTimes(1);
    expect(result.current.cart).toEqual([{ ...stalePriceItem, price: 250 }]);
  });

  it('activates validation when deferValidationUntilIdle flips to false', async () => {
    vi.useFakeTimers();
    setReadyState('interactive');

    const item = makeItem('prod-1', 100);
    mocks.getCartFromStorage.mockReturnValue([item]);
    mocks.validateStorefrontCart.mockResolvedValue({
      invalidProductIds: [],
      priceChanges: [{ id: 'prod-1', oldPrice: 100, newPrice: 120 }],
    });

    const { result, rerender } = setupHook();
    await advance(600);
    expect(mocks.validateStorefrontCart).not.toHaveBeenCalled();

    rerender(propsFor({ deferValidationUntilIdle: false }));
    await advance(500);
    expect(mocks.validateStorefrontCart).toHaveBeenCalledTimes(1);
    expect(result.current.cart).toEqual([{ ...item, price: 120 }]);
  });

  it('ignores in-flight validation results after switching merchants', async () => {
    vi.useFakeTimers();
    const [itemA, itemB] = [makeItem('item-a', 100), makeItem('item-b', 200)];
    mocks.getCartFromStorage.mockImplementation((slug: string | null) =>
      slug === 'store-b' ? [itemB] : [itemA]
    );

    let resolveValidation: (value: unknown) => void = () => {};
    mocks.validateStorefrontCart.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveValidation = resolve;
        })
    );

    const { result, rerender } = setupHook({
      deferValidationUntilIdle: false,
      validationActivationTimeoutMs: 0,
    });
    await advance(500);
    expect(mocks.validateStorefrontCart).toHaveBeenCalledTimes(1);

    rerender(
      propsFor({
        initialMerchantSlug: 'store-b',
        deferValidationUntilIdle: false,
        validationActivationTimeoutMs: 0,
      })
    );
    expect(result.current.cart).toEqual([itemB]);

    await act(async () => {
      resolveValidation({ invalidProductIds: ['item-a'], priceChanges: [] });
    });
    expect(mocks.applyValidationResults).not.toHaveBeenCalled();
    expect(result.current.cart).toEqual([itemB]);
  });

  it('handles updateCart no-ops, clearCart, and setMerchantSlug', async () => {
    const initial = makeItem('prod-1', 100);
    mocks.getCartFromStorage.mockReturnValue([initial]);

    const { result } = setupHook();
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    mocks.saveCartToStorage.mockClear();

    act(() => {
      expect(result.current.updateCart((prev) => prev)).toBe(false);
    });
    expect(mocks.saveCartToStorage).not.toHaveBeenCalled();

    const next = makeItem('prod-2', 300);
    act(() => {
      expect(result.current.updateCart((prev) => [...prev, next])).toBe(true);
      result.current.setMerchantSlug('store-updated');
      expect(result.current.merchantSlugRef.current).toBe('store-updated');
    });
    expect(result.current.cart).toEqual([initial, next]);
    expect(result.current.merchantSlug).toBe('store-updated');
    expect(mocks.saveMerchantSlugToStorage).toHaveBeenCalledWith(
      'store-updated'
    );

    act(() => {
      result.current.clearCart();
      expect(result.current.merchantSlugRef.current).toBeNull();
    });
    expect(result.current.cart).toEqual([]);
    expect(result.current.merchantSlug).toBeNull();
    expect(mocks.saveMerchantSlugToStorage).toHaveBeenCalledWith(null);
  });
});
