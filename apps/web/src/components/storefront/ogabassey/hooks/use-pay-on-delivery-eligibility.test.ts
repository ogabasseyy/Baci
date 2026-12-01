import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePayOnDeliveryEligibility } from './use-pay-on-delivery-eligibility';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const TECNO_ID = '00000000-0000-4000-8000-000000000010';
const IPHONE_ID = '00000000-0000-4000-8000-000000000011';

describe('usePayOnDeliveryEligibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('partitions a mixed cart when the eligibility endpoint returns mixed itemEligibility', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [IPHONE_ID],
        itemEligibility: {
          [TECNO_ID]: true,
          [IPHONE_ID]: false,
        },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '320000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: '1000000.00',
          currency: 'NGN',
        },
      }),
    } as Response);

    const { result } = renderHook(() =>
      usePayOnDeliveryEligibility({
        merchantId: MERCHANT_ID,
        podMasterEnabled: true,
        currency: 'NGN',
        items: [
          { id: TECNO_ID, quantity: 1 },
          { id: IPHONE_ID, quantity: 1 },
        ],
      })
    );

    await waitFor(() => {
      expect(result.current.partitioned.mode).toBe('split');
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storefront/pay-on-delivery/eligibility',
      expect.objectContaining({ method: 'POST' })
    );
    expect(result.current.partitioned.podItems.map((i) => i.id)).toEqual([
      TECNO_ID,
    ]);
    expect(result.current.partitioned.prepaidItems.map((i) => i.id)).toEqual([
      IPHONE_ID,
    ]);
  });

  it('skips fetching and stays in single mode when POD master switch is off', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const { result } = renderHook(() =>
      usePayOnDeliveryEligibility({
        merchantId: MERCHANT_ID,
        podMasterEnabled: false,
        items: [{ id: TECNO_ID, quantity: 1 }],
      })
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.partitioned.mode).toBe('single');
  });
});
