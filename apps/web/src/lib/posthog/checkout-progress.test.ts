import { expect, it, vi } from 'vitest';
import { captureClientEvent } from './capture-client-event';
import { trackCheckoutProgress } from './checkout-progress';

vi.mock('./capture-client-event', () => ({ captureClientEvent: vi.fn() }));
it('sends handoffs immediately and batches ordinary interaction events', () => {
  trackCheckoutProgress('guest_selected');
  expect(captureClientEvent).toHaveBeenCalledWith(
    'checkout_progress',
    expect.objectContaining({
      channel: 'web',
      checkout_step: 'guest_selected',
    }),
    { sendInstantly: true }
  );
  trackCheckoutProgress('address_input_started');
  expect(captureClientEvent).toHaveBeenLastCalledWith(
    'checkout_progress',
    expect.objectContaining({ checkout_step: 'address_input_started' }),
    { sendInstantly: false }
  );
  vi.mocked(captureClientEvent).mockImplementationOnce(() => {
    throw new Error('offline');
  });
  expect(() => trackCheckoutProgress('google_started')).not.toThrow();
});
