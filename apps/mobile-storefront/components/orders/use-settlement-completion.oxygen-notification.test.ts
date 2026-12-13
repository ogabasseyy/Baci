import { expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { trackCheckoutPaymentCompletedOnce } from '@/services/analytics';
import { useSettlementCompletion } from './use-settlement-completion';

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: jest.fn(),
}));

it('reports Oxygen settlement once and waits for inventory proof before recording the conversion', async () => {
  jest.useFakeTimers();
  const orderId = 'order-with-oxygen';
  const trackingToken = 'oxygen-tracking-token';
  const response = (inventoryConfirmed: boolean) =>
    Response.json({
      order: {
        id: orderId,
        order_number: 'ORD-OXYGEN',
        payment_status: 'paid',
        shipping_status: 'pending',
        inventory_confirmed: inventoryConfirmed,
        total: 100_000,
      },
    });
  const fetchSpy = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response(false))
    .mockResolvedValueOnce(response(true));
  const onPaymentConfirmed = jest.fn();
  const trackCompletion = jest.mocked(trackCheckoutPaymentCompletedOnce);
  trackCompletion.mockResolvedValue('emitted');

  try {
    renderHook(() =>
      useSettlementCompletion({
        orderId,
        paymentMethod: 'oxygen',
        trackingToken,
        onPaymentConfirmed,
        pollIntervalMs: 1000,
      })
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(onPaymentConfirmed).toHaveBeenCalledTimes(1);
    expect(onPaymentConfirmed).toHaveBeenCalledWith({ orderId, trackingToken });
    expect(trackCompletion).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(onPaymentConfirmed).toHaveBeenCalledTimes(1);
    expect(trackCompletion).toHaveBeenCalledTimes(1);
    expect(trackCompletion).toHaveBeenCalledWith(
      expect.objectContaining({ orderId, paymentMethod: 'oxygen' })
    );
  } finally {
    fetchSpy.mockRestore();
    jest.useRealTimers();
  }
});
