import { renderHook, waitFor } from '@testing-library/react-native';
import type { CartItem } from '@/stores/cart-store';
import { usePayOnDeliveryEligibility } from './usePayOnDeliveryEligibility';

jest.mock('@/env', () => ({
  EXPO_PUBLIC_API_URL: 'https://usebaci.com',
}));

const POD_PRODUCT = '11111111-1111-4111-8111-111111111111';
const ONLINE_PRODUCT = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ID = '33333333-3333-4333-8333-333333333333';

const MIXED_ITEMS = [
  {
    id: 'line-1',
    product_id: POD_PRODUCT,
    name: 'Galaxy S25',
    price: 250000,
    quantity: 1,
  },
  {
    id: 'line-2',
    product_id: ONLINE_PRODUCT,
    name: 'OLED TV',
    price: 900000,
    quantity: 1,
  },
] as unknown as CartItem[];

describe('usePayOnDeliveryEligibility (mobile-storefront)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('partitions mixed carts when server returns per-item POD eligibility', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_PRODUCT],
        itemEligibility: {
          [POD_PRODUCT]: true,
          [ONLINE_PRODUCT]: false,
        },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '250000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      }),
    });

    const { result } = renderHook(() =>
      usePayOnDeliveryEligibility({
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        items: MIXED_ITEMS,
      })
    );

    await waitFor(() => {
      expect(result.current.partitioned.mode).toBe('split');
    });

    expect(result.current.partitioned.podItems).toHaveLength(1);
    expect(result.current.partitioned.prepaidItems).toHaveLength(1);
    expect(result.current.failed).toBe(false);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://usebaci.com/api/storefront/pay-on-delivery/eligibility',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('stays in single mode and skips fetch when POD master switch is off', () => {
    const { result } = renderHook(() =>
      usePayOnDeliveryEligibility({
        merchantId: MERCHANT_ID,
        merchantSlug: 'ogabassey',
        podMasterEnabled: false,
        items: MIXED_ITEMS,
      })
    );

    expect(result.current.partitioned.mode).toBe('single');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('invalidates cached eligibility and refetches when an item catalog price is refreshed in place', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: false,
          reasonCode: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
          ineligibleProductIds: [],
          itemEligibility: { [MIXED_ITEMS[0].product_id]: true },
          podGroupSummary: null,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [MIXED_ITEMS[0].product_id]: true },
          podGroupSummary: null,
        }),
      });

    const { result, rerender } = renderHook(
      ({ price }: { price: number }) =>
        usePayOnDeliveryEligibility({
          merchantSlug: 'ogabassey',
          podMasterEnabled: true,
          items: [{ ...MIXED_ITEMS[0], price }],
        }),
      { initialProps: { price: 200000 } }
    );

    await waitFor(() => {
      expect(result.current.eligibility?.eligible).toBe(false);
    });

    rerender({ price: 100000 });
    expect(result.current.loading).toBe(true);
    expect(result.current.eligibility).toBeNull();

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.eligibility?.eligible).toBe(true);
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
