// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product, ProductVariant } from '@/lib/products';
import {
  type ProductCartSubmissionInput,
  useProductCartSubmission,
} from './use-product-cart-submission';

const {
  mockAddToCart,
  mockAwaitingTenantBinding,
  mockSetMerchantSlug,
  mockToast,
  mockTrackAddToCart,
} = vi.hoisted(() => ({
  mockAddToCart: vi.fn(),
  mockAwaitingTenantBinding: { value: false },
  mockSetMerchantSlug: vi.fn(),
  mockToast: vi.fn(),
  mockTrackAddToCart: vi.fn(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: mockAddToCart,
    awaitingTenantBinding: mockAwaitingTenantBinding.value,
    setMerchantSlug: mockSetMerchantSlug,
  }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('@/lib/event-tracking', () => ({
  trackEvent: {
    addToCart: mockTrackAddToCart,
    productView: vi.fn(),
  },
}));

const merchant = {
  id: 'merchant-1',
  slug: 'ogabassey',
} as ProductCartSubmissionInput['merchant'];

function simpleProduct(overrides: Record<string, unknown> = {}): Product {
  return {
    condition: 'new',
    has_variants: false,
    id: 'product-1',
    manage_stock: true,
    name: 'Phone',
    price: 500_000,
    stock: 5,
    ...overrides,
  } as Product;
}

function variant(overrides: Record<string, unknown> = {}): ProductVariant {
  return {
    attributes: { color: 'Blue' },
    id: 'variant-1',
    merchant_id: 'merchant-1',
    product_id: 'product-1',
    stock_quantity: 3,
    ...overrides,
  } as ProductVariant;
}

function input(
  overrides: Partial<ProductCartSubmissionInput> = {}
): ProductCartSubmissionInput {
  return {
    currentPrice: 500_000,
    currentVariantSelection: null,
    effectiveVariantAttributes: {},
    merchant,
    product: simpleProduct(),
    quantity: 1,
    selectedCondition: 'new',
    selectedOffer: null,
    ...overrides,
  };
}

describe('useProductCartSubmission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAwaitingTenantBinding.value = false;
  });

  it('adds a simple product with the merchant slug and confirmation without tracking it twice', () => {
    const { result } = renderHook(() => useProductCartSubmission(input()));

    act(() => {
      result.current();
    });

    const product = simpleProduct();
    expect(mockSetMerchantSlug).toHaveBeenCalledWith('ogabassey');
    expect(mockAddToCart).toHaveBeenCalledWith(product, 1, undefined);
    // Regression: the shared cart action reports add_to_cart; tracking here
    // as well double-counted every default-template PDP add.
    expect(mockTrackAddToCart).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Added to cart!' })
    );
  });

  it('carries the variant price and availability onto the cart line', () => {
    const selected = variant();
    const { result } = renderHook(() =>
      useProductCartSubmission(
        input({
          currentPrice: 450_000,
          currentVariantSelection: { variant: selected },
          effectiveVariantAttributes: { color: 'Blue' },
          product: simpleProduct({ has_variants: true }),
        })
      )
    );

    act(() => {
      result.current();
    });

    expect(mockAddToCart).toHaveBeenCalledWith(
      expect.objectContaining({ price: 450_000, stock: 3 }),
      1,
      {
        condition: 'new',
        variantAttributes: { color: 'Blue' },
        variantId: 'variant-1',
      }
    );
  });

  it('uses parent stock while marking an off-policy variant unmanaged', () => {
    const selected = variant({
      effective_policy: 'off',
      inventory_tracking_policy: 'off',
      stock_quantity: 0,
    });
    const { result } = renderHook(() =>
      useProductCartSubmission(
        input({
          currentVariantSelection: { variant: selected },
          product: simpleProduct({ has_variants: true, manage_stock: false }),
        })
      )
    );

    act(() => {
      result.current();
    });

    expect(mockAddToCart).toHaveBeenCalledWith(
      expect.objectContaining({ manage_stock: false, stock: 5 }),
      1,
      expect.objectContaining({ variantId: 'variant-1' })
    );
  });

  it('keeps standard-tracked variant stock managed on an unmanaged parent', () => {
    const selected = variant({
      effective_policy: 'standard',
      inventory_tracking_policy: 'standard',
      stock_quantity: 3,
    });
    const { result } = renderHook(() =>
      useProductCartSubmission(
        input({
          currentVariantSelection: { variant: selected },
          product: simpleProduct({ has_variants: true, manage_stock: false }),
        })
      )
    );

    act(() => {
      result.current();
    });

    expect(mockAddToCart).toHaveBeenCalledWith(
      expect.objectContaining({ manage_stock: true, stock: 3 }),
      1,
      expect.objectContaining({ variantId: 'variant-1' })
    );
  });

  it('submits an offer selection with the offer id', () => {
    const selectedOffer = {
      condition: 'open_box',
      id: 'offer-1',
      price: 400_000,
      stock_quantity: 2,
    } as ProductCartSubmissionInput['selectedOffer'];
    const { result } = renderHook(() =>
      useProductCartSubmission(
        input({
          currentPrice: 400_000,
          selectedCondition: 'open_box',
          selectedOffer,
        })
      )
    );

    act(() => {
      result.current();
    });

    expect(mockAddToCart).toHaveBeenCalledWith(
      expect.objectContaining({ price: 400_000, stock: 2 }),
      1,
      { condition: 'open_box', offerId: 'offer-1' }
    );
  });

  it('requires a variant choice for variant products', () => {
    const { result } = renderHook(() =>
      useProductCartSubmission(
        input({ product: simpleProduct({ has_variants: true }) })
      )
    );

    act(() => {
      result.current();
    });

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Select a variant',
        variant: 'destructive',
      })
    );
    expect(mockAddToCart).not.toHaveBeenCalled();
  });

  it('shows a failure toast without tracking when caps reject the add', () => {
    mockAddToCart.mockReturnValueOnce('rejected');
    const { result } = renderHook(() => useProductCartSubmission(input()));

    act(() => {
      result.current();
    });

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Unable to add to cart',
        variant: 'destructive',
      })
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Added to cart!' })
    );
    expect(mockTrackAddToCart).not.toHaveBeenCalled();
  });

  it('defers cart mutations without reporting an out-of-stock error while awaitingTenantBinding is true', () => {
    mockAwaitingTenantBinding.value = true;
    const { result } = renderHook(() => useProductCartSubmission(input()));

    act(() => {
      result.current();
    });

    expect(mockAddToCart).not.toHaveBeenCalled();
    expect(mockSetMerchantSlug).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Preparing your cart',
      })
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Unable to add to cart' })
    );
  });
});
