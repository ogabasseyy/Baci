import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import { useCartPagePodSplit } from './use-cart-page-pod-split';

const POD_ID = '11111111-1111-4111-8111-111111111111';
const ONLINE_A = '22222222-2222-4222-8222-222222222222';
const ONLINE_B = '33333333-3333-4333-8333-333333333333';

const MIXED_CART = [
  { id: POD_ID, cartItemId: 'c-pod', name: 'Phone', price: 200000, quantity: 1 },
  { id: ONLINE_A, cartItemId: 'c-a', name: 'TV', price: 500000, quantity: 1 },
  { id: ONLINE_B, cartItemId: 'c-b', name: 'Watch', price: 150000, quantity: 1 },
] as unknown as CartItem[];

describe('useCartPagePodSplit', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retains rejected items and surfaces an error when Undo cannot restore every removed item', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_A, ONLINE_B],
        itemEligibility: {
          [POD_ID]: true,
          [ONLINE_A]: false,
          [ONLINE_B]: false,
        },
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

    const removeFromCart = vi.fn();
    const addToCart = vi
      .fn()
      .mockReturnValueOnce('applied')
      .mockReturnValueOnce('rejected');

    const { result } = renderHook(() =>
      useCartPagePodSplit({
        basePath: '/ogabassey',
        currency: 'NGN',
        displayCart: MIXED_CART,
        hasPriceNegotiation: false,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        addToCart,
        removeFromCart,
        onOpenIdentityModal: vi.fn(),
        onNavigate: vi.fn(),
        isAuthenticated: true,
      })
    );

    await waitFor(() => {
      expect(result.current.isSplitPodCart).toBe(true);
    });

    act(() => {
      result.current.handleRemoveOnlineItems();
    });
    expect(removeFromCart).toHaveBeenCalledTimes(2);
    expect(result.current.removedOnlineItems).toHaveLength(2);

    act(() => {
      result.current.handleUndoRemoveOnlineItems();
    });
    // First item restored, second rejected -> only rejected item remains for retry.
    expect(result.current.removedOnlineItems).toHaveLength(1);
    expect(result.current.removedOnlineItems?.[0]?.cartItemId).toBe('c-b');
    expect(result.current.undoError).toMatch(/1 item could not be restored/i);
  });

  it('preserves quiz voucher credentials when restoring removed online-only items', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      Response.json({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [ONLINE_A],
        itemEligibility: {
          [POD_ID]: true,
          [ONLINE_A]: false,
        },
        podGroupSummary: null,
      })
    );

    const voucherCart = [
      { id: POD_ID, cartItemId: 'c-pod', name: 'Phone', price: 200000, quantity: 1 },
      {
        id: ONLINE_A,
        cartItemId: 'c-voucher',
        name: 'Quiz Prize',
        price: 0,
        quantity: 1,
        quizAwardId: 'award-123',
        quizVoucherToken: 'tok-xyz',
      },
    ] as unknown as CartItem[];

    const removeFromCart = vi.fn();
    const addToCart = vi.fn().mockReturnValue('applied');

    const { result } = renderHook(() =>
      useCartPagePodSplit({
        basePath: '/ogabassey',
        currency: 'NGN',
        displayCart: voucherCart,
        hasPriceNegotiation: false,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        podMasterEnabled: true,
        addToCart,
        removeFromCart,
        onOpenIdentityModal: vi.fn(),
        onNavigate: vi.fn(),
        isAuthenticated: true,
      })
    );

    await waitFor(() => {
      expect(result.current.isSplitPodCart).toBe(true);
    });

    act(() => {
      result.current.handleRemoveOnlineItems();
    });
    act(() => {
      result.current.handleUndoRemoveOnlineItems();
    });

    expect(addToCart).toHaveBeenCalledWith(
      expect.objectContaining({ cartItemId: 'c-voucher' }),
      1,
      expect.objectContaining({
        quizAwardId: 'award-123',
        quizVoucherToken: 'tok-xyz',
      })
    );
  });
});
