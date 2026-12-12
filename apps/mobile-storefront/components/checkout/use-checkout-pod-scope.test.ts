import { act, renderHook, waitFor } from '@testing-library/react-native';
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

  it('stays blocked on group=prepaid when eligibility returns HTTP 200 POD_CONFIGURATION_UNAVAILABLE with empty map', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CONFIGURATION_UNAVAILABLE',
        ineligibleProductIds: [],
        itemEligibility: {},
        podGroupSummary: null,
      }),
    });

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

    await waitFor(() => {
      expect(result.current.scopedGroupStatus).toBe('error');
    });

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.items).toEqual([]);
    expect(result.current.subtotal).toBe(0);
  });

  it('stays blocked on group=prepaid when itemEligibility omits any cart item', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_PRODUCT],
        itemEligibility: { [ONLINE_PRODUCT]: false },
        podGroupSummary: null,
      }),
    });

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

    await waitFor(() => {
      expect(result.current.scopedGroupStatus).toBe('error');
    });

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.items).toEqual([]);
    expect(result.current.subtotal).toBe(0);
  });

  it('blocks scoped ?group=pod checkout fail-closed when POD master toggle is disabled', () => {
    (useMerchantPaymentSettings as jest.Mock).mockReturnValue({
      data: { pay_on_delivery_enabled: false },
      isLoading: false,
    });

    const { result } = renderHook(() =>
      useCheckoutPodScope({
        allItems: MIXED_ITEMS,
        allSubtotal: 700000,
        groupParam: 'pod',
        clearCart: jest.fn(),
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupStatus).toBe('error');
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

  it('synchronously re-blocks scoped checkout when cart items change after a prior lookup', async () => {
    const OFFER_ID = '44444444-4444-4444-8444-444444444444';
    const NEW_POD_PRODUCT = '55555555-5555-4555-8555-555555555555';
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: false,
          reasonCode: 'POD_CART_ITEM_INELIGIBLE',
          ineligibleProductIds: [ONLINE_PRODUCT],
          itemEligibility: { [POD_PRODUCT]: true, [ONLINE_PRODUCT]: false },
          podGroupSummary: null,
        }),
      })
      .mockReturnValueOnce(new Promise(() => undefined));

    const initialItems = [
      { ...MIXED_ITEMS[0], offer_id: OFFER_ID },
      MIXED_ITEMS[1],
    ] as unknown as CartItem[];

    const { result, rerender } = renderHook(
      ({ allItems }: { allItems: CartItem[] }) =>
        useCheckoutPodScope({
          allItems,
          allSubtotal: 700000,
          groupParam: 'prepaid',
          clearCart: jest.fn(),
          merchantId: MERCHANT_ID,
          merchantSlug: 'ogabassey',
        }),
      { initialProps: { allItems: initialItems } }
    );

    await waitFor(() => {
      expect(result.current.scopedGroupBlocked).toBe(false);
      expect(result.current.items).toHaveLength(1);
    });
    const firstBody = JSON.parse(
      (global.fetch as jest.Mock).mock.calls[0][1].body as string
    );
    expect(firstBody.items[0].offerId).toBe(OFFER_ID);

    // Cart changes (e.g. shared-cart refresh adds a new POD item) -> must block immediately
    rerender({
      allItems: [
        ...initialItems,
        {
          id: 'line-new',
          product_id: NEW_POD_PRODUCT,
          name: 'Watch',
          price: 100000,
          quantity: 1,
        } as unknown as CartItem,
      ],
    });
    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.items).toEqual([]);
  });

  it('blocks submission and keeps scopedItemIds empty when group=prepaid has no matching items', async () => {
    const clearCart = jest.fn();
    const podOnlyItems = [MIXED_ITEMS[0]];
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        eligible: true,
        reasonCode: null,
        ineligibleProductIds: [],
        itemEligibility: { [POD_PRODUCT]: true },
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
        allItems: podOnlyItems,
        allSubtotal: 200000,
        groupParam: 'prepaid',
        clearCart,
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(result.current.scopedGroupStatus).toBe('empty');
    });

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.items).toEqual([]);
    expect(result.current.subtotal).toBe(0);
    expect(result.current.scopedItemIds).toEqual([]);
    expect(result.current.checkoutGroupBanner).toBeNull();

    await result.current.clearCartForCheckout();
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('preserves appliedDiscountAmount for POD re-evaluation in group=pod when negotiated item is outside scopedItems', async () => {
    const itemsWithNegotiatedPrepaid = [
      MIXED_ITEMS[0],
      {
        ...MIXED_ITEMS[1],
        negotiatedPrice: 420000,
        negotiationStatus: 'accepted',
      },
    ] as unknown as CartItem[];

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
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
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [POD_PRODUCT]: true },
          podGroupSummary: null,
        }),
      });

    const { result } = renderHook(() =>
      useCheckoutPodScope({
        allItems: itemsWithNegotiatedPrepaid,
        allSubtotal: 620000,
        groupParam: 'pod',
        appliedDiscountAmount: 15000,
        clearCart: jest.fn(),
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(result.current.podLoading).toBe(false);
    });

    const discountedBody = JSON.parse(
      (global.fetch as jest.Mock).mock.calls[1][1].body as string
    );
    expect(discountedBody.discountAmount).toBe(15000);
    expect(discountedBody.items).toHaveLength(1);
    expect(discountedBody.items[0].productId).toBe(POD_PRODUCT);
    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0]?.id).toBe('line-pod');
    expect(result.current.podEligible).toBe(true);
  });

  it('suppresses discountAmount and skips discounted POD re-evaluation when scopedItems contain an accepted negotiated item', async () => {
    const negotiatedPodItems = [
      {
        ...MIXED_ITEMS[0],
        negotiatedPrice: 180000,
        negotiationStatus: 'accepted',
      },
    ] as unknown as CartItem[];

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

    jest.useFakeTimers();
    try {
      const { result } = renderHook(() =>
        useCheckoutPodScope({
          allItems: negotiatedPodItems,
          allSubtotal: 180000,
          groupParam: 'pod',
          appliedDiscountAmount: 15000,
          clearCart: jest.fn(),
          merchantId: MERCHANT_ID,
          merchantSlug: 'ogabassey',
        })
      );

      await act(async () => {
        await jest.runOnlyPendingTimersAsync();
      });

      expect(result.current.scopedGroupBlocked).toBe(false);
      expect(result.current.podLoading).toBe(false);
      expect(global.fetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        await jest.runAllTimersAsync();
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(result.current.items).toHaveLength(1);
      expect(result.current.podEligible).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
