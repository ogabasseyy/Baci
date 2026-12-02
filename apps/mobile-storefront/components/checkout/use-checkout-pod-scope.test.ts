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

  it('forwards merchant payout currency and omits currency when unset instead of hardcoding NGN', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        eligible: true,
        reasonCode: null,
        ineligibleProductIds: [],
        itemEligibility: { [POD_PRODUCT]: true },
        podGroupSummary: null,
      }),
    });

    renderHook(() =>
      useCheckoutPodScope({
        allItems: [MIXED_ITEMS[0]],
        allSubtotal: 200000,
        groupParam: 'all',
        clearCart: jest.fn(),
        currency: 'USD',
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    const firstBody = JSON.parse(
      (global.fetch as jest.Mock).mock.calls[0][1].body as string
    );
    expect(firstBody.currency).toBe('USD');

    (global.fetch as jest.Mock).mockClear();
    renderHook(() =>
      useCheckoutPodScope({
        allItems: [MIXED_ITEMS[0]],
        allSubtotal: 200000,
        groupParam: 'all',
        clearCart: jest.fn(),
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    const secondBody = JSON.parse(
      (global.fetch as jest.Mock).mock.calls[0][1].body as string
    );
    expect(secondBody.currency).toBeUndefined();
  });

  it('blocks group=prepaid checkout while eligibility is pending or failed instead of falling back to allItems', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));

    const { result } = renderHook(() =>
      useCheckoutPodScope({
        allItems: MIXED_ITEMS,
        allSubtotal: 700000,
        groupParam: 'prepaid',
        clearCart: jest.fn(),
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupStatus).toBe('loading');
    expect(result.current.items).toEqual([]);
    expect(result.current.subtotal).toBe(0);

    await waitFor(() => {
      expect(result.current.scopedGroupStatus).toBe('error');
    });

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.items).toEqual([]);
    expect(result.current.subtotal).toBe(0);
  });

  it('fails closed on POD eligibility when cart items have no evaluable UUID product IDs', () => {
    const legacyItems = [
      {
        id: 'legacy-1',
        product_id: 'legacy-non-uuid',
        name: 'Legacy Item',
        price: 50000,
        quantity: 1,
      },
    ] as unknown as CartItem[];

    const { result } = renderHook(() =>
      useCheckoutPodScope({
        allItems: legacyItems,
        allSubtotal: 50000,
        groupParam: 'all',
        clearCart: jest.fn(),
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    expect(result.current.podEligible).toBe(false);
    expect(result.current.podReasonMessage).toBeTruthy();
  });
});
