import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { fetchSharedCartProducts } from './shared-cart-client';
import {
  CART_ID,
  MERCHANT_ID,
  mockAdopted,
  resetCartSessionHintForTests,
  SLUG,
} from './shared-cart-provisioning.test-support';
import { useSharedCart } from './use-shared-cart';
export function setupCartActions() {
  afterEach(() => {
    resetCartSessionHintForTests();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetCartSessionHintForTests();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
    mockAdopted();
  });
}
export async function linkedHook() {
  const hook = renderHook(() =>
    useSharedCart({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      sessionGeneration: 1,
    })
  );
  await waitFor(() => expect(hook.result.current.cartId).toBe(CART_ID));
  vi.clearAllMocks();
  vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
  return hook;
}
