import { QueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { proceedFromShipmentDetails } from './proceedFromShipmentDetails';

const db = vi.hoisted(() => ({
  from: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: db }));
vi.mock('react-native', () => ({ Alert: { alert: vi.fn() } }));

function params() {
  return {
    fulfillmentDetails: { imei: '', serialNumber: '', items: [] },
    fulfillmentItemIndex: 0,
    merchantId: 'merchant-1',
    order: undefined,
    queryClient: new QueryClient(),
    requiresShipmentDetails: true,
    setFulfillmentItemIndex: vi.fn(),
    setIsShipmentSubmitting: vi.fn(),
    setShipmentFlowStep: vi.fn(),
  };
}

const timestamp = '2026-12-05T18:45:12.123456+00:00';

function persistenceParams() {
  const input = {
    ...params(),
    order: {
      id: 'order-1',
      updated_at: timestamp,
      fulfillment_details: null,
      shipping_status: 'processing',
    } as NonNullable<Parameters<typeof proceedFromShipmentDetails>[0]['order']>,
    fulfillmentDetails: {
      imei: '',
      serialNumber: '',
      items: [
        {
          id: 'item-1',
          orderItemId: 'item-1',
          productName: 'Example Tablet',
          unitIndex: 1,
          unitCount: 2,
          imei: '353456789012345',
          serialNumber: '',
        },
        {
          id: 'item-2',
          orderItemId: 'item-1',
          productName: 'Example Tablet',
          unitIndex: 2,
          unitCount: 2,
          imei: '',
          serialNumber: '',
        },
      ],
    },
  };
  const queryKey = ['order', input.order.id, input.merchantId, 'all'];
  input.queryClient.setQueryData(queryKey, input.order);
  return { input, queryKey };
}

describe('proceedFromShipmentDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.from.mockReturnValue(db);
    db.update.mockReturnValue(db);
    db.eq.mockReturnValue(db);
    db.select.mockReturnValue(db);
    db.maybeSingle.mockReset();
  });
  it('continues without a write for orders that do not require identifiers', async () => {
    const input = { ...params(), requiresShipmentDetails: false };
    await proceedFromShipmentDetails(input);
    expect(input.setShipmentFlowStep).toHaveBeenCalledWith('method');
    expect(db.from).not.toHaveBeenCalled();
  });

  it('stays on details when required identifiers are missing', async () => {
    const input = params();
    await proceedFromShipmentDetails(input);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Required',
      expect.stringMatching(/IMEI or serial/)
    );
    expect(input.setShipmentFlowStep).not.toHaveBeenCalled();
  });
  it('saves the current item, updates the receipt cache, and advances to the next item', async () => {
    const { input, queryKey } = persistenceParams();
    const saved = {
      fulfillment_details: { imei: '353456789012345' },
      updated_at: '2026-12-05T18:45:13.234567+00:00',
    };
    db.maybeSingle.mockResolvedValueOnce({ data: saved, error: null });

    await proceedFromShipmentDetails(input);

    expect(db.from).toHaveBeenCalledWith('orders');
    expect(db.eq.mock.calls).toEqual([
      ['id', 'order-1'],
      ['merchant_id', 'merchant-1'],
      ['updated_at', timestamp],
    ]);
    expect(db.update).toHaveBeenCalledWith({
      fulfillment_details: expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ imei: '353456789012345' }),
        ]),
      }),
    });
    expect(input.queryClient.getQueryData(queryKey)).toEqual({
      ...input.order,
      ...saved,
    });
    expect(input.setFulfillmentItemIndex).toHaveBeenCalledWith(1);
    expect(input.setShipmentFlowStep).not.toHaveBeenCalled();
    expect(input.setIsShipmentSubmitting.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    { error: null, title: 'Order changed', invalidated: true },
    {
      error: { message: 'Write failed' },
      title: 'Could not save details',
      invalidated: false,
    },
  ])('keeps the form open for $title', async ({
    error,
    title,
    invalidated,
  }) => {
    const { input, queryKey } = persistenceParams();
    db.maybeSingle.mockResolvedValueOnce({ data: null, error });

    await proceedFromShipmentDetails(input);

    expect(input.queryClient.getQueryData(queryKey)).toEqual(input.order);
    expect(input.queryClient.getQueryState(queryKey)?.isInvalidated).toBe(
      invalidated
    );
    expect(Alert.alert).toHaveBeenCalledWith(title, expect.any(String));
    expect(input.setFulfillmentItemIndex).not.toHaveBeenCalled();
    expect(input.setShipmentFlowStep).not.toHaveBeenCalled();
    expect(input.setIsShipmentSubmitting.mock.calls).toEqual([[true], [false]]);
  });
});
