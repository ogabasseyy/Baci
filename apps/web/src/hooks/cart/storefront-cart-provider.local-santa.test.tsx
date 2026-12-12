import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MerchantContext } from '@/hooks/merchant/merchant-context';
import type { MerchantContextType } from '@/hooks/merchant/types';
import { useCart } from './cart-context';
import { getStorefrontCartStorageKey } from './cart-storage';
import { StorefrontCartProvider } from './storefront-cart-provider';
import {
  createLocalStorageMock,
  makeProviderProduct,
  PROVIDER_SLUG,
} from './storefront-cart-provider.test-support';

vi.mock('./track-cart-add', () => ({ trackCartAdd: vi.fn() }));

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });
const merchant = {
  merchant: { slug: PROVIDER_SLUG, payout_currency: 'NGN' },
  loading: false,
} as MerchantContextType;
const phone = { ...makeProviderProduct(), max_discount_percentage: 2 };
const grant = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <MerchantContext.Provider value={merchant}>
      <StorefrontCartProvider
        merchantSlug={PROVIDER_SLUG}
        sharedCartEnabled={false}
        deferValidationUntilIdle
      >
        {children}
      </StorefrontCartProvider>
    </MerchantContext.Provider>
  );
}

async function localCart() {
  const hook = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(hook.result.current.isHydrated).toBe(true));
  return hook;
}

describe('local Santa cart controls', () => {
  beforeEach(() => storage.clear());

  it('keeps the pinned unit separate when a shopper adds, edits and removes the ordinary product', async () => {
    const { result, unmount } = await localCart();
    act(() => {
      expect(
        result.current.addToCart(phone, 1, {
          santaOffer: {
            productId: phone.id,
            name: phone.name,
            slug: 'phone',
            santaOfferId: grant,
            catalogPrice: 100,
            grantedPrice: 98,
            currency: 'NGN',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        })
      ).toBe('applied');
      expect(result.current.addToCart(phone, 1)).toBe('applied');
    });
    const [santa, ordinary] = result.current.cart;
    expect(ordinary.cartItemId).toBe(phone.id);
    expect(santa.cartItemId).not.toBe(ordinary.cartItemId);
    expect(santa.cartItemId).not.toContain(grant);
    act(() => {
      result.current.updateQuantity(ordinary.cartItemId, 3);
      result.current.updateQuantity(santa.cartItemId, 2);
    });
    expect(result.current.cart).toMatchObject([
      { quantity: 1, negotiatedPrice: 98 },
      { quantity: 3, price: 100 },
    ]);
    unmount();
    const reloaded = await localCart();
    expect(reloaded.result.current.cart.map((item) => item.cartItemId)).toEqual(
      [santa.cartItemId, ordinary.cartItemId]
    );
    act(() => reloaded.result.current.removeFromCart(ordinary.cartItemId));
    expect(reloaded.result.current.cart).toMatchObject([
      { cartItemId: santa.cartItemId, quantity: 1, negotiatedPrice: 98 },
    ]);
    act(() => reloaded.result.current.removeFromCart(santa.cartItemId));
    expect(reloaded.result.current.cart).toEqual([]);
  });

  it('repairs old colliding ids on reload and removes only the Santa line', async () => {
    const ordinary = { ...phone, cartItemId: phone.id, quantity: 2 };
    storage.setItem(
      getStorefrontCartStorageKey(PROVIDER_SLUG),
      JSON.stringify([
        {
          ...ordinary,
          isSantaOffer: true,
          santaOfferId: grant,
          quantity: 1,
          negotiatedPrice: 98,
          negotiationStatus: 'accepted',
        },
        ordinary,
      ])
    );
    const { result } = await localCart();
    const [santa] = result.current.cart;
    expect(santa.cartItemId).not.toBe(phone.id);
    expect(santa.cartItemId).not.toContain(grant);
    act(() => result.current.removeFromCart(santa.cartItemId));
    expect(result.current.cart).toMatchObject([
      { cartItemId: phone.id, quantity: 2, price: 100 },
    ]);
  });
});
