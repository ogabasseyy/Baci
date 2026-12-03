import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import {
  consumeScopedCheckoutOrderCleanup,
  recordScopedCheckoutOrderCleanup,
} from '../pod-checkout-subset';
import {
  resolvePodCheckoutDestination,
  useCheckoutPodLifecycle,
} from './use-checkout-pod-lifecycle';
import type { useCheckoutPodGroup } from './use-checkout-pod-scope';

type PodScope = ReturnType<typeof useCheckoutPodGroup>;

const POD_PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const ONLINE_PRODUCT_ID = '22222222-2222-4222-8222-222222222222';

function makePodScope(overrides: Partial<PodScope> = {}): PodScope {
  return {
    checkoutGroup: 'pod',
    groupedCart: [],
    isPartialGroup: true,
    awaitingGroupResolution: false,
    scopedGroupResolutionFailed: false,
    scopedGroupBlocked: false,
    checkoutGroupBanner: { group: 'pod', activeCount: 1, remainingCount: 1 },
    fullEligibility: {
      eligible: false,
      reasonCode: 'POD_CART_ITEM_INELIGIBLE',
      ineligibleProductIds: [ONLINE_PRODUCT_ID],
      itemEligibility: {
        [POD_PRODUCT_ID]: true,
        [ONLINE_PRODUCT_ID]: false,
      },
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '200000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
      },
    },
    fullLoading: false,
    fullFailed: false,
    hasEvaluableItems: true,
    ...overrides,
  };
}

describe('useCheckoutPodLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('resolves selectedSharedCartLineIds for partial shared carts and flags missing line IDs', () => {
    const withServerIds = [
      {
        id: POD_PRODUCT_ID,
        cartItemId: 'cart-pod-1',
        serverLineId: 'server-line-pod-1',
        name: 'Phone',
        price: 200000,
        quantity: 1,
      },
    ] as unknown as CartItem[];

    const { result, rerender } = renderHook(
      ({ checkoutCart }: { checkoutCart: CartItem[] }) =>
        useCheckoutPodLifecycle({
          checkoutCart,
          clearCart: vi.fn(),
          currencyCode: 'NGN',
          discountAmount: 0,
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
          podMasterEnabled: true,
          podScope: makePodScope(),
          refreshSharedCart: vi.fn(async () => undefined),
          removeFromCart: vi.fn(),
          sharedCartEnabled: true,
        }),
      { initialProps: { checkoutCart: withServerIds } }
    );

    expect(result.current.selectedSharedCartLineIds).toEqual([
      'server-line-pod-1',
    ]);
    expect(result.current.hasUnresolvedSharedCartSubset).toBe(false);
    expect(result.current.activePodAvailability.podEligible).toBe(true);

    rerender({
      checkoutCart: [
        {
          id: POD_PRODUCT_ID,
          cartItemId: 'cart-pod-1',
          name: 'Phone',
          price: 200000,
          quantity: 1,
        } as unknown as CartItem,
      ],
    });

    expect(result.current.selectedSharedCartLineIds).toBeUndefined();
    expect(result.current.hasUnresolvedSharedCartSubset).toBe(true);
  });

  it('removes only subset lines on local immediate completion and marks recorded order cleaned', () => {
    const clearCart = vi.fn();
    const removeFromCart = vi.fn();
    const checkoutCart = [
      {
        id: POD_PRODUCT_ID,
        cartItemId: 'cart-pod-1',
        name: 'Phone',
        price: 200000,
        quantity: 1,
      },
    ] as unknown as CartItem[];

    const { result } = renderHook(() =>
      useCheckoutPodLifecycle({
        checkoutCart,
        clearCart,
        currencyCode: 'NGN',
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        podScope: makePodScope({ isPartialGroup: true }),
        removeFromCart,
        sharedCartEnabled: false,
      })
    );

    result.current.recordOrderCleanup(['order-pod-1', 'ref-pod-1']);
    result.current.clearCartForCheckout();

    expect(removeFromCart).toHaveBeenCalledWith('cart-pod-1');
    expect(clearCart).not.toHaveBeenCalled();
    expect(consumeScopedCheckoutOrderCleanup(['order-pod-1'])).toEqual({
      status: 'already_cleaned',
    });
  });

  it('refreshes shared cart on partial shared completion and clears full cart when non-partial', () => {
    const clearCart = vi.fn();
    const refreshSharedCart = vi.fn(async () => undefined);
    const checkoutCart = [
      {
        id: POD_PRODUCT_ID,
        cartItemId: 'cart-pod-1',
        serverLineId: 'server-line-1',
        name: 'Phone',
        price: 200000,
        quantity: 1,
      },
    ] as unknown as CartItem[];

    const { result, rerender } = renderHook(
      ({ isPartialGroup }: { isPartialGroup: boolean }) =>
        useCheckoutPodLifecycle({
          checkoutCart,
          clearCart,
          currencyCode: 'NGN',
          discountAmount: 0,
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
          podMasterEnabled: true,
          podScope: makePodScope({ isPartialGroup }),
          refreshSharedCart,
          removeFromCart: vi.fn(),
          sharedCartEnabled: true,
        }),
      { initialProps: { isPartialGroup: true } }
    );

    result.current.clearCartForCheckout();
    expect(refreshSharedCart).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();

    rerender({ isPartialGroup: false });
    result.current.clearCartForCheckout();
    expect(clearCart).toHaveBeenCalledTimes(1);
  });

  it('clearCartForOrder cleans only the recorded order subset and leaves unrelated cart items intact', () => {
    let remainingIds = ['cart-prepaid-1', 'cart-pod-2'];
    const clearCart = vi.fn(() => {
      remainingIds = [];
    });
    const removeFromCart = vi.fn((id: string) => {
      remainingIds = remainingIds.filter((itemId) => itemId !== id);
    });

    recordScopedCheckoutOrderCleanup(['order-fence-1'], ['cart-prepaid-1'], true);

    const { result } = renderHook(() =>
      useCheckoutPodLifecycle({
        checkoutCart: [
          {
            id: POD_PRODUCT_ID,
            cartItemId: 'cart-pod-2',
            name: 'Phone',
            price: 200000,
            quantity: 1,
          } as unknown as CartItem,
        ],
        clearCart,
        currencyCode: 'NGN',
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        podScope: makePodScope({ checkoutGroup: 'all', isPartialGroup: false }),
        removeFromCart,
        sharedCartEnabled: false,
      })
    );

    result.current.clearCartForOrder('order-fence-1');

    expect(remainingIds).toEqual(['cart-pod-2']);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('binds delayed clearCartForCheckout to the recorded order scope even after shared-cart refresh flips isPartialGroup to false', () => {
    const clearCart = vi.fn();
    const refreshSharedCart = vi.fn(async () => undefined);
    const checkoutCart = [
      {
        id: ONLINE_PRODUCT_ID,
        cartItemId: 'cart-prepaid-1',
        serverLineId: 'server-line-prepaid-1',
        name: 'TV',
        price: 500000,
        quantity: 1,
      },
    ] as unknown as CartItem[];

    const { result, rerender } = renderHook(
      ({ isPartialGroup }: { isPartialGroup: boolean }) =>
        useCheckoutPodLifecycle({
          checkoutCart: isPartialGroup ? checkoutCart : [],
          clearCart,
          currencyCode: 'NGN',
          discountAmount: 0,
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
          podMasterEnabled: true,
          podScope: makePodScope({
            checkoutGroup: 'prepaid',
            isPartialGroup,
          }),
          refreshSharedCart,
          sharedCartEnabled: true,
        }),
      { initialProps: { isPartialGroup: true } }
    );

    result.current.recordOrderCleanup(['order-crypto-partial']);

    // Simulate foreground shared-cart refresh adopting the remaining POD items
    // while the crypto payment modal is still open (isPartialGroup -> false).
    rerender({ isPartialGroup: false });

    result.current.clearCartForCheckout();

    expect(refreshSharedCart).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('treats merchant pickup_station quotes as pickup while keeping carrier station quotes as pickup_station', () => {
    const baseAddress = {
      isNewMode: true,
      selectedId: null,
      addresses: [],
    };

    expect(
      resolvePodCheckoutDestination(
        {
          method: { selected: 'pickup_station' },
          quotes: {
            selected: { provider: 'MERCHANT', serviceTier: 'pickup' },
          },
          address: baseAddress,
        },
        { values: { newAddressState: 'Abuja' } },
        'NG'
      )
    ).toEqual({
      deliveryMethod: 'pickup',
      country: 'NG',
      state: 'Abuja',
    });

    expect(
      resolvePodCheckoutDestination(
        {
          method: { selected: 'pickup_station' },
          quotes: {
            selected: { provider: 'GIGL', serviceTier: 'standard' },
          },
          address: baseAddress,
        },
        { values: { newAddressState: 'Abuja' } },
        'NG'
      )
    ).toEqual({
      deliveryMethod: 'pickup_station',
      country: 'NG',
      state: 'Abuja',
    });
  });
});
