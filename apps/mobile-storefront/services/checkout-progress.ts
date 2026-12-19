import { createCheckoutProgressTracker } from '@baci/shared/contracts';
import { trackEvent } from './analytics-core';
export const trackCheckoutProgress = createCheckoutProgressTracker(
  'mobile_app',
  (event, properties) => {
    const step = properties.checkout_step;
    if (step === 'google_started' || step === 'apple_started') {
      trackEvent(event, properties, { flush: true });
    } else {
      trackEvent(event, properties);
    }
  }
);
