import { createCheckoutProgressTracker } from '@baci/shared/contracts';
import { captureClientEvent } from './capture-client-event';
export const trackCheckoutProgress = createCheckoutProgressTracker(
  'web',
  (event, properties) => {
    const step = properties.checkout_step;
    captureClientEvent(event, properties, {
      sendInstantly:
        step === 'checkout_pressed' ||
        step === 'sign_in_succeeded' ||
        step === 'guest_selected' ||
        step === 'google_started' ||
        step === 'apple_started' ||
        step === 'order_submit_pressed',
    });
  }
);
