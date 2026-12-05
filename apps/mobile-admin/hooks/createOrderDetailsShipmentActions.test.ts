import { QueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  StatusBar: () => null,
  Alert: { alert: vi.fn() },
}));

vi.mock('@/lib/order-shipment', () => ({
  getDispatchPhoneFromOrder: vi.fn(() => null),
  getInitialFulfillmentDetails: vi.fn(() => ({
    imei: '',
    items: [],
    serialNumber: '',
  })),
  areFulfillmentDetailsComplete: vi.fn(() => false),
  getFirstIncompleteFulfillmentItemIndex: vi.fn(() => 0),
  shouldPersistFulfillmentDetails: vi.fn(() => false),
}));

const writeOrder = vi.hoisted(() => ({
  from: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { from: writeOrder.from } }));

vi.mock('./completeOrderShipment', () => ({
  completeOrderShipment: vi.fn(),
}));

import {
  areFulfillmentDetailsComplete,
  shouldPersistFulfillmentDetails,
} from '@/lib/order-shipment';
import { completeOrderShipment } from './completeOrderShipment';
import { createOrderDetailsShipmentActions } from './createOrderDetailsShipmentActions';
import { OrderStatusUpdateError } from './orders/order-status-update-error';

function makeActions(
  overrides?: Partial<Parameters<typeof createOrderDetailsShipmentActions>[0]>
) {
  return createOrderDetailsShipmentActions({
    fulfillmentDetails: { imei: '', items: [], serialNumber: '' },
    fulfillmentItemIndex: 0,
    fulfillmentItems: [],
    handleSaveRider: vi.fn(),
    merchantId: undefined,
    order: undefined,
    pendingShipmentMode: 'self_fulfillment',
    providerBookingAvailable: false,
    providerLabel: null,
    queryClient: {} as never,
    requiresShipmentDetails: false,
    riderPhone: '',
    runAfterShipmentFlowDismissed: (task: () => void) => task(),
    setFulfillmentDetails: vi.fn(),
    setFulfillmentItemIndex: vi.fn(),
    setIsShipmentSubmitting: vi.fn(),
    setPendingShipmentMode: vi.fn(),
    setRiderPhone: vi.fn(),
    setShipmentFlowStep: vi.fn(),
    setShowShipmentFlow: vi.fn(),
    setSuccessModal: vi.fn(),
    shipmentFlowStep: 'details',
    showShipmentFlow: false,
    updateStatus: vi.fn(),
    ...overrides,
  });
}

describe('createOrderDetailsShipmentActions', () => {
  beforeEach(() => {
    writeOrder.update.mockClear();
    writeOrder.from.mockReturnValue(writeOrder);
    writeOrder.update.mockReturnValue(writeOrder);
    writeOrder.eq.mockReturnValue(writeOrder);
    writeOrder.select.mockReturnValue(writeOrder);
    writeOrder.maybeSingle.mockReset();
  });

  it('saves identifiers and refreshes receipt data before advancing to shipping', async () => {
    const queryClient = new QueryClient();
    const queryKey = ['order', 'order-1', 'merchant-1', 'all'];
    const order = {
      id: 'order-1',
      fulfillment_details: null,
      shipping_status: 'processing',
      updated_at: '2026-12-03T12:00:00Z',
    };
    queryClient.setQueryData(queryKey, order);
    const saved = {
      fulfillment_details: { imei: '353456789012345' },
      updated_at: '2026-12-03T12:01:00Z',
    };
    writeOrder.maybeSingle.mockResolvedValueOnce({ data: saved, error: null });
    const setShipmentFlowStep = vi.fn();
    const updateStatus = vi.fn();
    vi.mocked(shouldPersistFulfillmentDetails).mockReturnValueOnce(true);
    vi.mocked(areFulfillmentDetailsComplete).mockReturnValueOnce(true);
    const actions = makeActions({
      fulfillmentDetails: {
        imei: '353456789012345',
        items: [],
        serialNumber: '',
      },
      merchantId: 'merchant-1',
      order: order as Parameters<
        typeof createOrderDetailsShipmentActions
      >[0]['order'],
      queryClient,
      requiresShipmentDetails: true,
      setShipmentFlowStep,
      updateStatus,
    });

    await actions.proceedFromFulfillmentDetails();

    expect(writeOrder.update).toHaveBeenCalledWith({
      fulfillment_details: expect.objectContaining({ imei: '353456789012345' }),
    });
    expect(writeOrder.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(writeOrder.eq).toHaveBeenCalledWith('updated_at', order.updated_at);
    expect(queryClient.getQueryData(queryKey)).toEqual({ ...order, ...saved });
    expect(setShipmentFlowStep).toHaveBeenCalledWith('method');
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it('keeps the identifier step open if the order changed before saving', async () => {
    vi.mocked(shouldPersistFulfillmentDetails).mockReturnValueOnce(true);
    vi.mocked(areFulfillmentDetailsComplete).mockReturnValueOnce(true);
    writeOrder.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const setShipmentFlowStep = vi.fn();
    const setIsShipmentSubmitting = vi.fn();
    const actions = makeActions({
      fulfillmentDetails: { imei: '', items: [], serialNumber: 'DEVICE-1' },
      merchantId: 'merchant-1',
      order: { id: 'order-1', updated_at: 'original' } as never,
      queryClient: new QueryClient(),
      requiresShipmentDetails: true,
      setShipmentFlowStep,
      setIsShipmentSubmitting,
    });

    await actions.proceedFromFulfillmentDetails();

    expect(setShipmentFlowStep).not.toHaveBeenCalled();
    expect(setIsShipmentSubmitting).toHaveBeenLastCalledWith(false);
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Order changed',
      expect.any(String)
    );
  });

  it('opens an earlier detail item directly from Dispatch', () => {
    const setShipmentFlowStep = vi.fn();
    const setFulfillmentItemIndex = vi.fn();
    const actions = makeActions({
      requiresShipmentDetails: true,
      showShipmentFlow: true,
      shipmentFlowStep: 'rider',
      setShipmentFlowStep,
      setFulfillmentItemIndex,
    });

    actions.handleGoBackToShipmentStep(0);

    expect(setShipmentFlowStep).toHaveBeenCalledWith('details');
    expect(setFulfillmentItemIndex).toHaveBeenCalledWith(0);
  });

  it('cannot use the back-step action to skip ahead to Dispatch', () => {
    const setShipmentFlowStep = vi.fn();
    const actions = makeActions({
      requiresShipmentDetails: true,
      showShipmentFlow: true,
      shipmentFlowStep: 'method',
      setShipmentFlowStep,
    });

    actions.handleGoBackToShipmentStep(2);

    expect(setShipmentFlowStep).not.toHaveBeenCalled();
  });

  it('closes the booking flow and asks the merchant to check status once the sheet has gone when the shipment outcome is unconfirmed', async () => {
    vi.mocked(Alert.alert).mockClear();
    const setShowShipmentFlow = vi.fn();
    const afterDismiss: Array<() => void> = [];
    vi.mocked(completeOrderShipment).mockRejectedValueOnce(
      new OrderStatusUpdateError(
        'Check the order before booking again.',
        'SHIPMENT_BOOKING_UNCONFIRMED'
      )
    );
    const actions = makeActions({
      order: { id: 'order-1' } as never,
      pendingShipmentMode: 'provider',
      providerBookingAvailable: true,
      runAfterShipmentFlowDismissed: (task) => afterDismiss.push(task),
      setShowShipmentFlow,
    });

    await actions.proceedFromShipmentMethod();

    expect(setShowShipmentFlow).toHaveBeenCalledWith(false);
    expect(Alert.alert).not.toHaveBeenCalled();

    for (const task of afterDismiss) task();
    expect(Alert.alert).toHaveBeenCalledWith(
      'Check shipment status',
      'Check the order before booking again.'
    );
  });

  it('bugfix: opens the success dialog only after the shipment sheet has gone', async () => {
    const setSuccessModal = vi.fn();
    const afterDismiss: Array<() => void> = [];
    vi.mocked(completeOrderShipment).mockResolvedValueOnce({
      actionLabel: '',
      actionVariant: 'default',
      message: 'Shipment booked',
      showAction: false,
      subMessage: '',
      title: 'Shipment Booked',
    } as never);
    const actions = makeActions({
      order: { id: 'order-1' } as never,
      pendingShipmentMode: 'provider',
      providerBookingAvailable: true,
      runAfterShipmentFlowDismissed: (task) => afterDismiss.push(task),
      setSuccessModal,
    });

    await actions.proceedFromShipmentMethod();

    expect(setSuccessModal).not.toHaveBeenCalled();
    for (const task of afterDismiss) task();
    expect(setSuccessModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Shipment Booked', visible: true })
    );
  });

  it('does nothing in openShipmentFlow when order is undefined', () => {
    const setShowShipmentFlow = vi.fn();
    const actions = makeActions({ setShowShipmentFlow });

    actions.openShipmentFlow();

    expect(setShowShipmentFlow).not.toHaveBeenCalled();
  });

  it('resets state in closeShipmentFlow', () => {
    const setShowShipmentFlow = vi.fn();
    const setShipmentFlowStep = vi.fn();
    const setIsShipmentSubmitting = vi.fn();
    const actions = makeActions({
      setShowShipmentFlow,
      setShipmentFlowStep,
      setIsShipmentSubmitting,
    });

    actions.closeShipmentFlow();

    expect(setShowShipmentFlow).toHaveBeenCalledWith(false);
    expect(setShipmentFlowStep).toHaveBeenCalledWith('details');
    expect(setIsShipmentSubmitting).toHaveBeenCalledWith(false);
  });

  it('shows alert when fulfillment details are required but missing', () => {
    const setShipmentFlowStep = vi.fn();
    const actions = makeActions({
      requiresShipmentDetails: true,
      setShipmentFlowStep,
    });

    actions.proceedFromFulfillmentDetails();

    expect(Alert.alert).toHaveBeenCalledWith('Required', expect.any(String));
    expect(setShipmentFlowStep).not.toHaveBeenCalled();
  });

  it('advances to method step when fulfillment details are not required', () => {
    const setShipmentFlowStep = vi.fn();
    const actions = makeActions({
      requiresShipmentDetails: false,
      setShipmentFlowStep,
    });

    actions.proceedFromFulfillmentDetails();

    expect(setShipmentFlowStep).toHaveBeenCalledWith('method');
  });

  it('advances through required fulfillment items before shipping', async () => {
    const setFulfillmentItemIndex = vi.fn();
    const setShipmentFlowStep = vi.fn();
    writeOrder.maybeSingle.mockResolvedValueOnce({
      data: {
        fulfillment_details: { imei: '353456789012345' },
        updated_at: 'saved',
      },
      error: null,
    });
    const actions = makeActions({
      merchantId: 'merchant-1',
      order: { id: 'order-1', updated_at: 'original' } as never,
      queryClient: new QueryClient(),
      fulfillmentDetails: {
        imei: '353456789012345',
        items: [
          {
            id: 'item-1:1',
            imei: '353456789012345',
            orderItemId: 'item-1',
            productName: '13" iPad Air',
            serialNumber: '',
            unitCount: 1,
            unitIndex: 0,
          },
          {
            id: 'item-2:1',
            imei: '',
            orderItemId: 'item-2',
            productName: 'Apple Pencil Pro',
            serialNumber: '',
            unitCount: 1,
            unitIndex: 0,
          },
        ],
        serialNumber: '',
      },
      fulfillmentItemIndex: 0,
      requiresShipmentDetails: true,
      setFulfillmentItemIndex,
      setShipmentFlowStep,
    });

    await actions.proceedFromFulfillmentDetails();

    expect(writeOrder.update).toHaveBeenCalledOnce();
    expect(setFulfillmentItemIndex).toHaveBeenCalledWith(1);
    expect(setShipmentFlowStep).not.toHaveBeenCalledWith('method');
  });

  it('notifies the caller before alerting on provider booking errors', async () => {
    const onProviderBookingError = vi.fn();
    vi.mocked(completeOrderShipment).mockRejectedValue(
      new OrderStatusUpdateError(
        'Insufficient merchant wallet balance.',
        'MERCHANT_WALLET_INSUFFICIENT'
      )
    );
    const actions = makeActions({
      onProviderBookingError,
      order: { id: 'order-1' } as never,
      pendingShipmentMode: 'provider',
    });

    await actions.proceedFromShipmentMethod();

    expect(onProviderBookingError).toHaveBeenCalledOnce();
    expect(Alert.alert).toHaveBeenCalledWith(
      'Error',
      'Insufficient merchant wallet balance.'
    );
  });

  it('still alerts the original booking error when recovery refresh fails', async () => {
    const onProviderBookingError = vi
      .fn()
      .mockRejectedValue(new Error('wallet summary failed'));
    vi.mocked(completeOrderShipment).mockRejectedValue(
      new OrderStatusUpdateError(
        'Insufficient merchant wallet balance.',
        'MERCHANT_WALLET_INSUFFICIENT'
      )
    );
    const actions = makeActions({
      onProviderBookingError,
      order: { id: 'order-1' } as never,
      pendingShipmentMode: 'provider',
    });

    await actions.proceedFromShipmentMethod();

    expect(Alert.alert).toHaveBeenCalledWith(
      'Error',
      'Insufficient merchant wallet balance.'
    );
  });

  it('alerts that the quote was updated when reconfirmation is required', async () => {
    vi.mocked(completeOrderShipment).mockRejectedValue(
      new OrderStatusUpdateError(
        'The shipping quote changed or expired.',
        'MERCHANT_WALLET_QUOTE_RECONFIRM_REQUIRED'
      )
    );
    const actions = makeActions({
      order: { id: 'order-1' } as never,
      pendingShipmentMode: 'provider',
    });

    await actions.proceedFromShipmentMethod();

    expect(Alert.alert).toHaveBeenCalledWith(
      'Quote updated',
      'The shipping quote changed or expired.'
    );
  });
});
