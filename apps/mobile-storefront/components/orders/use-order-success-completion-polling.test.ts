import { expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { useInvoiceGeneratedCapture } from '@/components/checkout/use-invoice-generated-capture';
import { useOrderSuccessCompletionPolling } from './use-order-success-completion-polling';
import { useSettlementCompletion } from './use-settlement-completion';

jest.mock('@/components/checkout/use-invoice-generated-capture', () => ({
  useInvoiceGeneratedCapture: jest.fn(),
}));
jest.mock('./use-settlement-completion', () => ({
  useSettlementCompletion: jest.fn(),
}));

it('forwards server-confirmed settlement to the notification caller', () => {
  const mockedSettlement = jest.mocked(useSettlementCompletion);
  const { result, rerender } = renderHook(
    (trackingToken: string) =>
      useOrderSuccessCompletionPolling({
        disabled: false,
        orderId: 'order-1',
        paymentMethod: 'klump',
        trackingToken,
      }),
    { initialProps: 'token-1' }
  );

  expect(result.current).toBe(false);
  act(() => {
    mockedSettlement.mock.lastCall?.[0].onPaymentConfirmed?.({
      orderId: 'order-1',
      trackingToken: 'token-1',
    });
  });
  expect(result.current).toBe(true);
  rerender('token-2');
  expect(result.current).toBe(false);
  expect(useInvoiceGeneratedCapture).toHaveBeenCalledWith(
    expect.objectContaining({ orderId: 'order-1' })
  );
});
