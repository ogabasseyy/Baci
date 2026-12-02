import { renderHook, waitFor } from '@testing-library/react-native';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { type CartItem, useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { useCheckoutScopedCart } from './use-checkout-scoped-cart';

const mockUseCartCheckoutSnapshot = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ group: 'pod' }),
}));
jest.mock('@/env', () => ({
  EXPO_PUBLIC_API_URL: 'https://usebaci.com',
}));
jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  useMerchantPaymentSettings: jest.fn(),
}));
jest.mock('@/hooks/use-cart-checkout-snapshot', () => ({
  useCartCheckoutSnapshot: (scopedIds?: readonly string[]) => {
    mockUseCartCheckoutSnapshot(scopedIds);
    return { status: 'ready', review: null, retry: jest.fn() };
  },
}));

const POD_PRODUCT = '11111111-1111-4111-8111-111111111111';
const ONLINE_PRODUCT = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ID = '33333333-3333-4333-8333-333333333333';

describe('useCheckoutScopedCart stability with shared checkoutReview', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockUseCartCheckoutSnapshot.mockReset();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_PRODUCT],
        itemEligibility: { [POD_PRODUCT]: true, [ONLINE_PRODUCT]: false },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '210000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      }),
    });
    (useMerchantPaymentSettings as jest.Mock).mockReturnValue({
      data: { pay_on_delivery_enabled: true },
    });
    useCartStore.setState({
      items: [
        {
          id: 'line-pod',
          product_id: POD_PRODUCT,
          name: 'Phone',
          price: 200000,
          quantity: 1,
        },
        {
          id: 'line-online',
          product_id: ONLINE_PRODUCT,
          name: 'TV',
          price: 500000,
          quantity: 1,
        },
      ] as unknown as CartItem[],
    });
    // Simulate shared cart checkoutReview already narrowed to ONLY line-pod
    useNativeSharedCartStore.setState({
      enabled: true,
      snapshot: {
        merchantId: MERCHANT_ID,
        cartId: 'cart-1',
        version: 4,
      } as never,
      checkoutReview: {
        merchantId: MERCHANT_ID,
        cartId: 'cart-1',
        cartVersion: 4,
        lines: [
          {
            lineId: 'line-pod',
            productId: POD_PRODUCT,
            quantity: 1,
            available: true,
            unitPriceMinor: 21000000,
          },
        ],
      } as never,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    useNativeSharedCartStore.setState({
      enabled: false,
      snapshot: null,
      checkoutReview: null,
    });
    useCartStore.setState({ items: [] });
  });

  it('keeps scopedItemIds and partial banner stable even after checkoutReview narrows to the subset', async () => {
    const { result } = renderHook(() =>
      useCheckoutScopedCart({
        appliedDiscountAmount: 0,
        currency: 'NGN',
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(result.current.podScope.scopedItemIds).toEqual(['line-pod']);
    });

    expect(result.current.podScope.checkoutGroupBanner).toEqual({
      group: 'pod',
      activeCount: 1,
      remainingCount: 1,
    });
    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0]?.id).toBe('line-pod');
    expect(mockUseCartCheckoutSnapshot).toHaveBeenLastCalledWith(['line-pod']);
  });
});
