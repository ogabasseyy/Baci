import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MerchantContext } from '@/hooks/merchant/merchant-context';
import type { MerchantContextType } from '@/hooks/merchant/types';
import { CartProvider, useCart } from './use-cart';

type AddToCartProduct = Parameters<ReturnType<typeof useCart>['addToCart']>[0];

// Mock logger to avoid console clutter
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: vi.fn((url: RequestInfo | URL, options?: RequestInit) =>
    globalThis.fetch(url, options)
  ),
}));

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
});

// Mock fetch
global.fetch = vi.fn();

describe('useCart - Validation', () => {
  beforeEach(() => {
    localStorageMock.clear();
    vi.clearAllMocks();
  });

  const mockProduct = {
    id: 'prod-1',
    merchant_id: 'merch-1',
    name: 'Test Product',
    description: '',
    status: 'active' as const,
    price: 100,
    manage_stock: true,
    stock: 10,
    image: '',
    imageLarge: '',
    imageHint: '',
    brand: 'Test Brand',
    gtin: '',
    mpn: '',
    slug: 'test-product',
    images: [],
    category_id: 'cat-1',
    sku: 'SKU-1',
  };

  it('rejects a Santa add after the cart switches merchants in the same event', async () => {
    const merchant = {
      merchant: { slug: 'winter-store', payout_currency: 'NGN' },
      loading: false,
    } as MerchantContextType;
    const { result } = renderHook(() => useCart(), {
      wrapper: ({ children }) => (
        <MerchantContext.Provider value={merchant}>
          <CartProvider merchantSlug="winter-store" deferValidationUntilIdle>
            {children}
          </CartProvider>
        </MerchantContext.Provider>
      ),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    const options = {
      santaOffer: {
        productId: mockProduct.id,
        slug: mockProduct.slug,
        name: mockProduct.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    act(() => {
      result.current.setMerchantSlug('another-store');
      expect(
        result.current.addToCart(
          { ...mockProduct, max_discount_percentage: 2 } as AddToCartProduct,
          1,
          options
        )
      ).toBe('rejected');
    });
    expect(result.current.cart).toEqual([]);
  });

  async function renderSantaCart() {
    const merchant = {
      merchant: { slug: 'winter-store', payout_currency: 'NGN' },
      loading: false,
    } as MerchantContextType;
    const { result } = renderHook(() => useCart(), {
      wrapper: ({ children }) => (
        <MerchantContext.Provider value={merchant}>
          <CartProvider
            merchantSlug="winter-store"
            enableSmartCartPro
            deferValidationUntilIdle
          >
            {children}
          </CartProvider>
        </MerchantContext.Provider>
      ),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    const santaProduct = {
      ...mockProduct,
      name: 'Santa Product',
      max_discount_percentage: 2,
    };
    const options = {
      santaOffer: {
        santaOfferId: '446f103d-9b08-4cc7-a425-8a36ea8a0543',
        productId: santaProduct.id,
        slug: santaProduct.slug,
        name: santaProduct.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    return { result, santaProduct, options };
  }

  it('reports the actual Santa add outcome across batched duplicate and removal writes', async () => {
    const { result, santaProduct, options } = await renderSantaCart();
    const initialResults: unknown[] = [];
    act(() => {
      initialResults.push(result.current.addToCart(mockProduct));
      initialResults.push(result.current.addToCart(santaProduct, 1, options));
    });
    expect(initialResults).toEqual(['applied', 'rejected']);
    expect(result.current.cart).toMatchObject([
      { name: mockProduct.name, quantity: 1, negotiationStatus: 'none' },
    ]);
    expect(result.current.lastAddedProduct).toBe(mockProduct);

    act(() => {
      result.current.removeFromCart(mockProduct.id);
      expect(result.current.addToCart(santaProduct, 1, options)).toBe(
        'applied'
      );
    });
    expect(result.current.cart).toMatchObject([
      { name: santaProduct.name, quantity: 1, negotiatedPrice: 98 },
    ]);
    expect(result.current.lastAddedProduct).toBe(santaProduct);
  });

  it('keeps a Santa unit independent when the same product is added at catalog price', async () => {
    const { result, santaProduct, options } = await renderSantaCart();
    act(() => {
      result.current.addToCart(santaProduct, 1, options);
      result.current.addToCart(santaProduct);
    });
    const [gift, regular] = result.current.cart;
    expect(result.current.cart).toHaveLength(2);
    expect(gift.cartItemId).not.toBe(regular.cartItemId);
    expect(gift.cartItemId).not.toContain(options.santaOffer.santaOfferId);
    expect(gift.santaOfferId).toBe(options.santaOffer.santaOfferId);
    act(() => {
      result.current.updateQuantity(gift.cartItemId, 2);
      result.current.updateQuantity(regular.cartItemId, 3);
    });
    expect(result.current.cart).toMatchObject([
      { isSantaOffer: true, quantity: 1, negotiatedPrice: 98 },
      { quantity: 3, negotiationStatus: 'none' },
    ]);
    act(() => result.current.removeFromCart(regular.cartItemId));
    expect(result.current.cart).toEqual([gift]);
    act(() => result.current.removeFromCart(gift.cartItemId));
    expect(result.current.cart).toEqual([]);
  });

  it('rejects an add callback captured before a cart account switch', async () => {
    let userId = 'first-buyer';
    const { result, rerender } = renderHook(() => useCart(), {
      wrapper: ({ children }) => (
        <CartProvider
          userId={userId}
          enableSmartCartPro
          deferValidationUntilIdle
        >
          {children}
        </CartProvider>
      ),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    const addToPreviousCart = result.current.addToCart;

    userId = 'second-buyer';
    rerender();
    act(() => {
      expect(addToPreviousCart(mockProduct)).toBe('rejected');
    });
    expect(result.current.cart).toEqual([]);
    expect(result.current.lastAddedProduct).toBeNull();

    act(() => {
      expect(result.current.addToCart(mockProduct)).toBe('applied');
    });
    expect(result.current.cart).toMatchObject([{ id: mockProduct.id }]);
  });

  it('removes ghost products and updates prices', async () => {
    // Setup initial cart with 2 products
    const initialCart = [
      { ...mockProduct, id: 'ghost-product', cartItemId: 'ghost-product' },
      {
        ...mockProduct,
        id: 'price-change-product',
        price: 100,
        cartItemId: 'price-change-product',
      },
      { ...mockProduct, id: 'valid-product', cartItemId: 'valid-product' },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    // Mock validation response
    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        invalidProductIds: ['ghost-product'],
        priceChanges: [
          { id: 'price-change-product', oldPrice: 100, newPrice: 150 },
        ],
      }),
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    // Wait for hydration
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    // Initial state check (before validation effect kicks in)
    // Note: The validation has a 500ms delay + async fetch

    // Wait for validation to complete
    await waitFor(
      () => {
        // Ghost product should be gone
        const ghost = result.current.cart.find((i) => i.id === 'ghost-product');
        expect(ghost).toBeUndefined();

        // Price should be updated
        const updated = result.current.cart.find(
          (i) => i.id === 'price-change-product'
        );
        expect(updated?.price).toBe(150);

        // Valid product should remain
        const valid = result.current.cart.find((i) => i.id === 'valid-product');
        expect(valid).toBeDefined();
      },
      { timeout: 2000 }
    );
  });

  it('handles empty or missing validation data safely', async () => {
    // Setup initial cart
    const initialCart = [
      { ...mockProduct, id: 'valid-product', cartItemId: 'valid-product' },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    // Mock empty response
    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({}), // Empty object, fields missing
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    // Should not crash and cart should remain
    await waitFor(
      () => {
        expect(result.current.cart).toHaveLength(1);
      },
      { timeout: 2000 }
    );
  });

  it('auto-selects the cheapest available variant for quick add flows', async () => {
    const variantProduct: AddToCartProduct = {
      ...mockProduct,
      id: 'variant-product',
      has_variants: true,
      manage_stock: true,
      variants: [
        {
          id: 'variant-256',
          product_id: 'variant-product',
          merchant_id: 'merch-1',
          price_override: 150,
          stock_quantity: 2,
          attributes: { storage: '256GB' },
        },
        {
          id: 'variant-128',
          product_id: 'variant-product',
          merchant_id: 'merch-1',
          price_override: 100,
          stock_quantity: 5,
          attributes: { storage: '128GB' },
        },
      ],
    };

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        invalidProductIds: [],
        priceChanges: [],
      }),
    });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(variantProduct, 1);
    });

    await waitFor(() => {
      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]).toMatchObject({
        id: 'variant-product',
        variantId: 'variant-128',
        selectedStorage: '128GB',
        price: 100,
      });
    });
  });

  it('normalizes legacy variant fields from localStorage', async () => {
    const initialCart = [
      {
        ...mockProduct,
        id: 'variant-product',
        price: '100',
        quantity: '2',
        variant_id: 'variant-128',
        variantColor: 'Black',
        variantStorage: '128GB',
      },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(result.current.cart[0]).toMatchObject({
      cartItemId:
        'variant-product::variant=variant-128::color=Black::storage=128GB',
      id: 'variant-product',
      price: 100,
      quantity: 2,
      selectedColor: 'Black',
      selectedStorage: '128GB',
      variantId: 'variant-128',
    });
  });

  it('preserves explicit zero values when normalizing stored numeric fields', async () => {
    const initialCart = [
      {
        ...mockProduct,
        id: 'free-sample',
        price: '0',
        quantity: '0',
      },
      {
        ...mockProduct,
        id: 'invalid-numbers',
        price: 'not-a-price',
        quantity: 'not-a-quantity',
      },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(
      result.current.cart.map((item) => ({
        id: item.id,
        price: item.price,
        quantity: item.quantity,
      }))
    ).toEqual([
      { id: 'free-sample', price: 0, quantity: 0 },
      { id: 'invalid-numbers', price: 0, quantity: 1 },
    ]);
  });

  it('backfills unique cart item ids for legacy lines with different options', async () => {
    const initialCart = [
      {
        ...mockProduct,
        id: 'variant-product',
        quantity: 1,
        variant_id: 'variant-128',
        variantColor: 'Black',
        variantStorage: '128GB',
      },
      {
        ...mockProduct,
        id: 'variant-product',
        quantity: 1,
        variant_id: 'variant-128',
        variantColor: 'Blue',
        variantStorage: '128GB',
      },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(result.current.cart.map((item) => item.cartItemId)).toEqual([
      'variant-product::variant=variant-128::color=Black::storage=128GB',
      'variant-product::variant=variant-128::color=Blue::storage=128GB',
    ]);
  });

  it('uses variantAttributes when legacy cart lines do not have selected option fields', async () => {
    const initialCart = [
      {
        ...mockProduct,
        id: 'variant-product',
        quantity: 1,
        variant_id: 'variant-128',
        variantAttributes: {
          color: 'Black',
          storage: '128GB',
        },
      },
      {
        ...mockProduct,
        id: 'variant-product',
        quantity: 1,
        variant_id: 'variant-128',
        variantAttributes: {
          color: 'Blue',
          storage: '128GB',
        },
      },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(
      result.current.cart.map((item) => ({
        cartItemId: item.cartItemId,
        selectedColor: item.selectedColor,
        selectedStorage: item.selectedStorage,
      }))
    ).toEqual([
      {
        cartItemId:
          'variant-product::variant=variant-128::color=Black::storage=128GB',
        selectedColor: 'Black',
        selectedStorage: '128GB',
      },
      {
        cartItemId:
          'variant-product::variant=variant-128::color=Blue::storage=128GB',
        selectedColor: 'Blue',
        selectedStorage: '128GB',
      },
    ]);
  });

  it('matches addToCart ids when legacy nested attributes include extra axes', async () => {
    const initialCart = [
      {
        ...mockProduct,
        id: 'iphone-15',
        quantity: 1,
        condition: 'open_box',
        variant_id: 'iphone15-openbox-128-black-esim',
        variantAttributes: {
          color: 'Black',
          ram: '8GB',
          sim_type: 'eSIM Only',
          storage: '128GB',
        },
      },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(result.current.cart[0]).toMatchObject({
      cartItemId:
        'iphone-15::variant=iphone15-openbox-128-black-esim::color=Black::condition=open_box::storage=128GB',
      selectedColor: 'Black',
      selectedStorage: '128GB',
      variantAttributes: {
        color: 'Black',
        ram: '8GB',
        sim_type: 'eSIM Only',
        storage: '128GB',
      },
    });
  });

  it('stores the default SKU-matrix variant condition for quick add flows', async () => {
    const skuMatrixProduct: AddToCartProduct = {
      ...mockProduct,
      id: 'iphone-15',
      has_variants: true,
      manage_stock: true,
      price: 900000,
      variants: [
        {
          id: 'iphone15-openbox-128-black-esim',
          product_id: 'iphone-15',
          merchant_id: 'merch-1',
          condition: 'open_box',
          price_override: 829000,
          stock_quantity: 3,
          attributes: {
            color: 'Black',
            sim_type: 'eSIM Only',
            storage: '128GB',
          },
        },
      ],
    };

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        invalidProductIds: [],
        priceChanges: [],
      }),
    });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(skuMatrixProduct, 1);
    });

    await waitFor(() => {
      expect(result.current.cart[0]).toMatchObject({
        id: 'iphone-15',
        condition: 'open_box',
        price: 829000,
        selectedColor: 'Black',
        selectedStorage: '128GB',
        variantAttributes: {
          color: 'Black',
          sim_type: 'eSIM Only',
          storage: '128GB',
        },
        variantId: 'iphone15-openbox-128-black-esim',
      });
    });
  });

  it('defers cart validation until interaction when requested', async () => {
    vi.useFakeTimers();

    const initialCart = [
      { ...mockProduct, id: 'valid-product', cartItemId: 'valid-product' },
    ];

    localStorageMock.setItem('baci-cart-guest', JSON.stringify(initialCart));

    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        invalidProductIds: [],
        priceChanges: [],
      }),
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider deferValidationUntilIdle>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.isHydrated).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.runOnlyPendingTimers();
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it('does not merge an exact-offer add into a V1 separator-format line', async () => {
    localStorageMock.setItem(
      'baci-cart-guest',
      JSON.stringify([
        {
          ...mockProduct,
          cartItemId: 'prod-1-used',
          condition: 'used',
          price: 500,
          quantity: 1,
        },
      ])
    );

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(
        { ...mockProduct, price: 420 } as AddToCartProduct,
        1,
        { condition: 'used', offerId: 'offer-b' }
      );
    });

    await waitFor(() => expect(result.current.cart).toHaveLength(2));
    // The V1 line keeps its unknown-identity price basis untouched.
    expect(result.current.cart[0]).toMatchObject({
      cartItemId: 'prod-1-used',
      price: 500,
      quantity: 1,
    });
    expect(result.current.cart[1]).toMatchObject({
      price: 420,
      offerId: 'offer-b',
      quantity: 1,
    });
  });

  it('still merges a condition-only add into a V1 separator-format line', async () => {
    localStorageMock.setItem(
      'baci-cart-guest',
      JSON.stringify([
        {
          ...mockProduct,
          cartItemId: 'prod-1-used',
          condition: 'used',
          price: 500,
          quantity: 1,
        },
      ])
    );

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CartProvider>{children}</CartProvider>
    );

    const { result } = renderHook(() => useCart(), { wrapper });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(
        { ...mockProduct, price: 500 } as AddToCartProduct,
        1,
        { condition: 'used' }
      );
    });

    await waitFor(() => expect(result.current.cart).toHaveLength(1));
    expect(result.current.cart[0]).toMatchObject({
      cartItemId: 'prod-1-used',
      quantity: 2,
    });
  });
});
