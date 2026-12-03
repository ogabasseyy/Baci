import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import {
  useActiveGroupPodEligibility,
  useCheckoutPodGroup,
} from './use-checkout-pod-scope';

const POD_ID = '11111111-1111-4111-8111-111111111111';
const ONLINE_ID = '22222222-2222-4222-8222-222222222222';

const MIXED_CART = [
  { id: POD_ID, cartItemId: 'c1', name: 'Phone', price: 200000, quantity: 1 },
  { id: ONLINE_ID, cartItemId: 'c2', name: 'TV', price: 500000, quantity: 1 },
] as unknown as CartItem[];

describe('useCheckoutPodGroup & useActiveGroupPodEligibility', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scopes checkout to POD items when group=pod and reports banner counts', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_ID],
        itemEligibility: { [POD_ID]: true, [ONLINE_ID]: false },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '200000.00',
          minimumProductSubtotal: '10000.00',
          maximumProductSubtotal: '500000.00',
          currency: 'NGN',
        },
      })
    );

    const { result } = renderHook(() => {
      const scope = useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'pod',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      });
      const pod = useActiveGroupPodEligibility({
        checkoutGroup: scope.checkoutGroup,
        checkoutCart: scope.groupedCart,
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
        fullEligibility: scope.fullEligibility,
        fullLoading: scope.fullLoading,
        fullFailed: scope.fullFailed,
        hasEvaluableItems: scope.hasEvaluableItems,
      });
      return { scope, pod };
    });

    await waitFor(() => {
      expect(result.current.scope.groupedCart).toHaveLength(1);
    });

    expect(result.current.scope.groupedCart[0]?.id).toBe(POD_ID);
    expect(result.current.scope.isPartialGroup).toBe(true);
    expect(result.current.scope.checkoutGroupBanner).toEqual({
      group: 'pod',
      activeCount: 1,
      remainingCount: 1,
    });
    expect(result.current.pod.podEligible).toBe(true);
    expect(result.current.pod.podReasonMessage).toBeNull();
  });

  it('disables POD and supplies a reason message when checking out mixed cart as group=all', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_ID],
        itemEligibility: { [POD_ID]: true, [ONLINE_ID]: false },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '200000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      })
    );

    const { result } = renderHook(() => {
      const scope = useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'all',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      });
      const pod = useActiveGroupPodEligibility({
        checkoutGroup: scope.checkoutGroup,
        checkoutCart: scope.groupedCart,
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
        fullEligibility: scope.fullEligibility,
        fullLoading: scope.fullLoading,
        fullFailed: scope.fullFailed,
        hasEvaluableItems: scope.hasEvaluableItems,
      });
      return { scope, pod };
    });

    await waitFor(() => {
      expect(result.current.pod.podLoading).toBe(false);
      expect(result.current.pod.podReasonMessage).toBeTruthy();
    });

    expect(result.current.scope.groupedCart).toHaveLength(2);
    expect(result.current.scope.isPartialGroup).toBe(false);
    expect(result.current.pod.podEligible).toBe(false);
  });

  it('fails closed on POD when eligibility fetch fails', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('network down'));

    const { result } = renderHook(() => {
      const scope = useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'all',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      });
      const pod = useActiveGroupPodEligibility({
        checkoutGroup: scope.checkoutGroup,
        checkoutCart: scope.groupedCart,
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
        fullEligibility: scope.fullEligibility,
        fullLoading: scope.fullLoading,
        fullFailed: scope.fullFailed,
        hasEvaluableItems: scope.hasEvaluableItems,
      });
      return { scope, pod };
    });

    await waitFor(() => {
      expect(result.current.scope.fullFailed).toBe(true);
    });

    expect(result.current.pod.podEligible).toBe(false);
    expect(result.current.pod.podReasonMessage).toContain('could not be verified');
  });

  it('blocks group=prepaid checkout while eligibility is pending or failed instead of falling back to the full cart', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('timeout'));

    const { result } = renderHook(() =>
      useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'prepaid',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      })
    );

    // While loading: never fall back to full cart
    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.groupedCart).toEqual([]);

    await waitFor(() => {
      expect(result.current.fullFailed).toBe(true);
    });

    // After failure: stays blocked with empty groupedCart instead of charging whole cart
    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupResolutionFailed).toBe(true);
    expect(result.current.groupedCart).toEqual([]);
  });

  it('stays blocked on group=prepaid when eligibility returns HTTP 200 POD_CONFIGURATION_UNAVAILABLE with empty map', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CONFIGURATION_UNAVAILABLE',
        ineligibleProductIds: [],
        itemEligibility: {},
        podGroupSummary: null,
      })
    );

    const { result } = renderHook(() =>
      useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'prepaid',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      })
    );

    await waitFor(() => {
      expect(result.current.fullEligibility).not.toBeNull();
    });

    expect(result.current.fullEligibility?.reasonCode).toBe(
      'POD_CONFIGURATION_UNAVAILABLE'
    );
    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupResolutionFailed).toBe(true);
    expect(result.current.groupedCart).toEqual([]);
  });

  it('stays blocked on group=prepaid when itemEligibility omits any cart item', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_ID],
        itemEligibility: { [ONLINE_ID]: false },
        podGroupSummary: null,
      })
    );

    const { result } = renderHook(() =>
      useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'prepaid',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
      })
    );

    await waitFor(() => {
      expect(result.current.fullEligibility).not.toBeNull();
    });

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupResolutionFailed).toBe(true);
    expect(result.current.groupedCart).toEqual([]);
  });

  it('blocks scoped ?group=pod checkout fail-closed when POD master toggle is disabled', () => {
    const { result } = renderHook(() =>
      useCheckoutPodGroup({
        cart: MIXED_CART,
        groupParam: 'pod',
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: false,
        currencyCode: 'NGN',
      })
    );

    expect(result.current.scopedGroupBlocked).toBe(true);
    expect(result.current.scopedGroupResolutionFailed).toBe(true);
    expect(result.current.groupedCart).toEqual([]);
  });

  it('fails closed on POD eligibility for ?group=pod when cart items have no evaluable UUID product IDs', () => {
    const nonUuidCart = [
      { id: 'legacy-item', cartItemId: 'c1', name: 'Legacy', price: 50000, quantity: 1 },
    ] as unknown as CartItem[];

    const { result } = renderHook(() =>
      useActiveGroupPodEligibility({
        checkoutGroup: 'pod',
        checkoutCart: nonUuidCart,
        discountAmount: 0,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
        fullEligibility: null,
        fullLoading: false,
        fullFailed: false,
        hasEvaluableItems: false,
      })
    );

    expect(result.current.podEligible).toBe(false);
    expect(result.current.podReasonMessage).toBeTruthy();
  });

  it('re-evaluates POD eligibility when a checkout destination is provided and surfaces POD_LOCATION_INELIGIBLE', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_LOCATION_INELIGIBLE',
        locationEligible: false,
        ineligibleProductIds: [],
        itemEligibility: { [POD_ID]: true },
        podGroupSummary: {
          eligible: false,
          reasonCode: 'POD_LOCATION_INELIGIBLE',
          subtotal: '200000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      })
    );

    const { result } = renderHook(() =>
      useActiveGroupPodEligibility({
        checkoutGroup: 'pod',
        checkoutCart: [MIXED_CART[0]],
        discountAmount: 0,
        destination: {
          deliveryMethod: 'door',
          country: 'NG',
          state: 'Abuja',
        },
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        currencyCode: 'NGN',
        fullEligibility: null,
        fullLoading: false,
        fullFailed: false,
        hasEvaluableItems: true,
      })
    );

    await waitFor(() => {
      expect(result.current.podLoading).toBe(false);
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/storefront/pay-on-delivery/eligibility',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"state":"Abuja"'),
      })
    );
    expect(result.current.podEligible).toBe(false);
    expect(result.current.podReasonMessage).toBe(
      "Pay on Delivery isn't available for this delivery location."
    );
  });
});
