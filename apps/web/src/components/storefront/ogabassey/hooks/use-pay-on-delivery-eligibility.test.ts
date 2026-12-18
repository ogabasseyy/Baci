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

  it('synchronously invalidates stale eligibility when cart inputs change and forwards offerId', async () => {
    const OFFER_ID = '00000000-0000-4000-8000-000000000099';
    let resolveSecond!: (value: Response) => void;
    const secondPromise = new Promise<Response>((resolve) => {
      resolveSecond = resolve;
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [TECNO_ID]: true },
          podGroupSummary: null,
        }),
      } as Response)
      .mockReturnValueOnce(secondPromise);

    const { result, rerender } = renderHook(
      ({
        items,
      }: {
        items: Array<{ id: string; offerId?: string; quantity: number }>;
      }) =>
        usePayOnDeliveryEligibility({
          merchantId: MERCHANT_ID,
          podMasterEnabled: true,
          currency: 'NGN',
          items,
        }),
      {
        initialProps: {
          items: [
            { id: TECNO_ID, offerId: OFFER_ID, quantity: 1 },
          ] as Array<{ id: string; offerId?: string; quantity: number }>,
        },
      }
    );

    await waitFor(() => {
      expect(result.current.eligibility?.eligible).toBe(true);
    });
    const firstBody = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(firstBody.items[0]?.offerId).toBe(OFFER_ID);

    // Mutate cart -> prior eligibility must be synchronously invalidated immediately
    rerender({
      items: [
        { id: TECNO_ID, offerId: OFFER_ID, quantity: 1 },
        { id: IPHONE_ID, quantity: 1 },
      ],
    });
    expect(result.current.eligibility).toBeNull();
    expect(result.current.loading).toBe(true);

    resolveSecond({
      ok: true,
      json: async () => ({
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [IPHONE_ID],
        itemEligibility: { [TECNO_ID]: true, [IPHONE_ID]: false },
        podGroupSummary: null,
      }),
    } as Response);

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.eligibility?.eligible).toBe(false);
    });
  });

  it('omits unaccepted negotiation prices and re-evaluates when negotiation is accepted', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [TECNO_ID]: true },
          podGroupSummary: null,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [TECNO_ID]: true },
          podGroupSummary: null,
        }),
      } as Response);

    const { result, rerender } = renderHook(
      ({ status }: { status: 'pending' | 'accepted' | 'rejected' }) =>
        usePayOnDeliveryEligibility({
          merchantId: MERCHANT_ID,
          podMasterEnabled: true,
          currency: 'NGN',
          items: [
            {
              id: TECNO_ID,
              quantity: 1,
              negotiatedPrice: 100000,
              negotiationStatus: status,
            },
          ],
        }),
      { initialProps: { status: 'pending' as 'pending' | 'accepted' | 'rejected' } }
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    const pendingBody = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(pendingBody.items[0]?.negotiatedPrice).toBeNull();

    rerender({ status: 'accepted' });
    expect(result.current.loading).toBe(true);
    expect(result.current.eligibility).toBeNull();

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    const acceptedBody = JSON.parse(fetchMock.mock.calls[1]?.[1]?.body as string);
    expect(acceptedBody.items[0]?.negotiatedPrice).toBe(100000);
  });

  it('invalidates cached eligibility and refetches when an item catalog price is refreshed in place', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: false,
          reasonCode: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
          ineligibleProductIds: [],
          itemEligibility: { [TECNO_ID]: true },
          podGroupSummary: null,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [TECNO_ID]: true },
          podGroupSummary: null,
        }),
      } as Response);

    const { result, rerender } = renderHook(
      ({ price }: { price: number }) =>
        usePayOnDeliveryEligibility({
          merchantId: MERCHANT_ID,
          podMasterEnabled: true,
          currency: 'NGN',
          items: [{ id: TECNO_ID, quantity: 1, price }],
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
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
