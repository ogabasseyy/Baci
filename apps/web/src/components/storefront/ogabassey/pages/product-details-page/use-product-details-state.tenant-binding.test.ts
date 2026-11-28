import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../../types';
import { useProductDetailsState } from './use-product-details-state';

const mockAddToCart = vi.fn();
const mockAwaitingTenantBinding = { value: true };
const mockRouterPush = vi.fn();
const mockToast = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush }),
  useSearchParams: () => new URLSearchParams('action=buy'),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: mockAddToCart,
    applyNegotiatedPrice: vi.fn(),
    awaitingTenantBinding: mockAwaitingTenantBinding.value,
    cart: [],
    removeFromCart: vi.fn(),
    updateQuantity: vi.fn(),
  }),
}));

vi.mock('@/hooks/merchant/use-merchant', () => ({
  useMerchantSafe: () => ({
    basePath: '/ogabassey',
    merchant: { id: 'm1', slug: 'ogabassey', business_name: 'Ogabassey' },
  }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('../../providers/v2-saved-context', () => ({
  useV2Saved: () => ({ isSaved: () => false, toggleSaved: vi.fn() }),
}));

const product = {
  id: 'product-1',
  name: 'Pixel 9',
  price: '₦5,000',
  rawPrice: 5000,
  image: 'https://example.com/default.jpg',
  description: '',
  condition: 'new',
} as Product;

describe('useProductDetailsState tenant binding gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAwaitingTenantBinding.value = true;
  });

  it('waits until awaitingTenantBinding settles before running action=buy', () => {
    const { rerender } = renderHook(() => useProductDetailsState(product));
    expect(mockAddToCart).not.toHaveBeenCalled();

    mockAwaitingTenantBinding.value = false;
    act(() => {
      rerender();
    });

    expect(mockAddToCart).toHaveBeenCalledOnce();
  });
});
