import { renderHook, waitFor } from '@testing-library/react-native';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import type { CartItem } from '@/stores/cart-store';
import { useCheckoutPodScope } from './use-checkout-pod-scope';

jest.mock('@/env', () => ({
  EXPO_PUBLIC_API_URL: 'https://usebaci.com',
}));

jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  useMerchantPaymentSettings: jest.fn(),
}));

const POD_PRODUCT = '11111111-1111-4111-8111-111111111111';
const ONLINE_PRODUCT = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ID = '33333333-3333-4333-8333-333333333333';

const MIXED_ITEMS = [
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
] as unknown as CartItem[];

describe('useCheckoutPodScope (mobile-storefront)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
    (useMerchantPaymentSettings as jest.Mock).mockReturnValue({
      data: { pay_on_delivery_enabled: true },
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('scopes checkout to POD items when group=pod and clears only checked-out items', async () => {
    const clearCart = jest.fn();
    const removeItem = jest.fn();
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_PRODUCT],
        itemEligibility: { [POD_PRODUCT]: true, [ONLINE_PRODUCT]: false },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '200000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      }),
    });

    const { result } = renderHook(() =>
      useCheckoutPodScope({
        allItems: MIXED_ITEMS,
        allSubtotal: 700000,
        groupParam: 'pod',
        clearCart,
        removeItem,
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(result.current.items).toHaveLength(1);
    });

    expect(result.current.items[0]?.id).toBe('line-pod');
    expect(result.current.subtotal).toBe(200000);
    expect(result.current.scopedItemIds).toEqual(['line-pod']);
    expect(result.current.podEligible).toBe(true);
    expect(result.current.checkoutGroupBanner).toEqual({
      group: 'pod',
      activeCount: 1,
      remainingCount: 1,
    });

    result.current.clearCartForCheckout();
    expect(removeItem).toHaveBeenCalledWith('line-pod');
    expect(clearCart).not.toHaveBeenCalled();
  });
});
