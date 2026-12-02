import { act, renderHook } from '@testing-library/react-native';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { usePayOnDeliveryEligibility } from '@/hooks/usePayOnDeliveryEligibility';
import type { CartItem } from '@/stores/cart-store';
import { useCartPodSplit } from './use-cart-pod-split';

jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  useMerchantPaymentSettings: jest.fn(),
}));

jest.mock('@/hooks/usePayOnDeliveryEligibility', () => ({
  usePayOnDeliveryEligibility: jest.fn(),
}));

const POD_ITEM = {
  id: 'line-pod',
  product_id: '11111111-1111-4111-8111-111111111111',
  name: 'Samsung Galaxy S25 Ultra',
  brand: 'Samsung',
  price: 200000,
  quantity: 1,
  negotiatedPrice: 180000,
  negotiationStatus: 'accepted',
  hasAssurance: true,
  assuranceRate: 0.05,
} as unknown as CartItem;

const PENDING_NEGOTIATION_ONLINE_ITEM = {
  id: 'line-online',
  product_id: '22222222-2222-4222-8222-222222222222',
  name: 'iPhone 16 Pro',
  brand: 'Apple',
  price: 500000,
  quantity: 1,
  negotiatedPrice: 400000,
  negotiationStatus: 'pending',
  hasAssurance: false,
} as unknown as CartItem;

describe('useCartPodSplit', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (useMerchantPaymentSettings as jest.Mock).mockReturnValue({
      data: { pay_on_delivery_enabled: true },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('prices split groups using accepted negotiations only and ignores pending/rejected proposals', () => {
    (usePayOnDeliveryEligibility as jest.Mock).mockReturnValue({
      loading: false,
      failed: false,
      hasEvaluableItems: true,
      eligibility: {
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [PENDING_NEGOTIATION_ONLINE_ITEM.product_id],
        itemEligibility: {
          [POD_ITEM.product_id]: true,
          [PENDING_NEGOTIATION_ONLINE_ITEM.product_id]: false,
        },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '180000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      },
      partitioned: {
        mode: 'split',
        podItems: [POD_ITEM],
        prepaidItems: [PENDING_NEGOTIATION_ONLINE_ITEM],
      },
    });

    const { result } = renderHook(() =>
      useCartPodSplit({
        items: [POD_ITEM, PENDING_NEGOTIATION_ONLINE_ITEM],
        removeItem: jest.fn(),
        currency: 'NGN',
      })
    );

    expect(result.current.isSplitPodCart).toBe(true);
    // Accepted negotiation: 180,000 + 5% assurance (9,000) = 189,000
    expect(result.current.podGroupTotal).toBe(189000);
    // Pending negotiation MUST use catalog price 500,000 (not proposed 400,000)
    expect(result.current.prepaidGroupTotal).toBe(500000);
    expect(result.current.podGroupSummary?.eligible).toBe(true);
  });

  it('removes online-only items with 6s undo window and restores them on undo', () => {
    const removeItem = jest.fn();
    const addItem = jest.fn();
    (usePayOnDeliveryEligibility as jest.Mock).mockReturnValue({
      loading: false,
      failed: false,
      hasEvaluableItems: true,
      eligibility: null,
      partitioned: {
        mode: 'split',
        podItems: [POD_ITEM],
        prepaidItems: [PENDING_NEGOTIATION_ONLINE_ITEM],
      },
    });

    const { result } = renderHook(() =>
      useCartPodSplit({
        items: [POD_ITEM, PENDING_NEGOTIATION_ONLINE_ITEM],
        addItem,
        removeItem,
        currency: 'NGN',
      })
    );

    act(() => {
      result.current.removeOnlineItems();
    });
    expect(removeItem).toHaveBeenCalledWith('line-online');
    expect(result.current.removedOnlineItemsCount).toBe(1);

    act(() => {
      result.current.undoRemoveOnlineItems();
    });
    expect(addItem).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: PENDING_NEGOTIATION_ONLINE_ITEM.product_id,
        price: 500000,
      })
    );
    expect(result.current.removedOnlineItemsCount).toBe(0);

    // Removing again and letting the 6s timer expire clears the undo banner
    act(() => {
      result.current.removeOnlineItems();
    });
    expect(result.current.removedOnlineItemsCount).toBe(1);
    act(() => {
      jest.advanceTimersByTime(6000);
    });
    expect(result.current.removedOnlineItemsCount).toBe(0);
  });

  it('returns zero group totals and no-op remove when cart is single mode', () => {
    const removeItem = jest.fn();
    (usePayOnDeliveryEligibility as jest.Mock).mockReturnValue({
      loading: false,
      failed: false,
      hasEvaluableItems: true,
      eligibility: null,
      partitioned: {
        mode: 'single',
        podItems: [POD_ITEM],
        prepaidItems: [],
      },
    });

    const { result } = renderHook(() =>
      useCartPodSplit({
        items: [POD_ITEM],
        removeItem,
        currency: 'NGN',
      })
    );

    expect(result.current.isSplitPodCart).toBe(false);
    expect(result.current.podGroupTotal).toBe(0);
    expect(result.current.prepaidGroupTotal).toBe(0);

    act(() => {
      result.current.removeOnlineItems();
    });
    expect(removeItem).not.toHaveBeenCalled();
  });
});
