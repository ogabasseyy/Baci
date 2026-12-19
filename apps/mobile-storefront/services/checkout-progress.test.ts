import { trackEvent } from './analytics-core';
import { trackCheckoutProgress } from './checkout-progress';

jest.mock('./analytics-core', () => ({ trackEvent: jest.fn() }));
it('flushes before leaving for social sign-in and contains SDK failures', () => {
  trackCheckoutProgress('google_started');
  expect(trackEvent).toHaveBeenCalledWith(
    'checkout_progress',
    expect.objectContaining({
      channel: 'mobile_app',
      checkout_step: 'google_started',
    }),
    { flush: true }
  );
  jest.mocked(trackEvent).mockImplementationOnce(() => {
    throw new Error('offline');
  });
  expect(() => trackCheckoutProgress('identity_opened')).not.toThrow();
});
