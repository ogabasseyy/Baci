import {
  buildCheckoutFunnelProperties,
  CHECKOUT_FUNNEL_EVENTS,
} from './checkout-funnel-analytics';
import type { AnalyticsProperties } from './ecommerce-analytics';

type CheckoutProgressStep =
  | 'checkout_pressed'
  | 'identity_opened'
  | 'identity_dismissed'
  | 'guest_selected'
  | 'code_requested'
  | 'code_sent'
  | 'code_verification_started'
  | 'google_started'
  | 'apple_started'
  | 'sign_in_succeeded'
  | 'sign_in_failed'
  | 'sign_in_cancelled'
  | 'contact_ready'
  | 'contact_invalid'
  | 'address_input_started'
  | 'place_selected'
  | 'saved_address_selected'
  | 'quote_requested'
  | 'quote_failed'
  | 'quote_empty'
  | 'quote_received'
  | 'fee_shown'
  | 'order_submit_pressed'
  | 'order_submit_blocked';

interface ProgressDetails {
  reason?:
    | 'timeout'
    | 'http'
    | 'request'
    | 'send'
    | 'verify'
    | 'social'
    | 'validation';
  shipping?: number;
  currency?: string;
}

/** Keep free text, form data, URLs, provider errors and raw quote objects out of PostHog. */
export function createCheckoutProgressTracker(
  channel: 'mobile_app' | 'web',
  capture: (
    event: typeof CHECKOUT_FUNNEL_EVENTS.progress,
    properties: AnalyticsProperties
  ) => void
) {
  return (step: CheckoutProgressStep, details: ProgressDetails = {}) => {
    try {
      capture(
        CHECKOUT_FUNNEL_EVENTS.progress,
        buildCheckoutFunnelProperties({
          channel,
          source: channel === 'web' ? 'web_checkout' : 'mobile_app',
          checkoutStep: step,
          reason: details.reason,
          shipping:
            typeof details.shipping === 'number' &&
            Number.isFinite(details.shipping) &&
            details.shipping >= 0
              ? details.shipping
              : undefined,
          currency:
            details.currency && /^[A-Z]{3}$/.test(details.currency)
              ? details.currency
              : undefined,
        })
      );
    } catch {
      // Analytics must never interrupt checkout or turn a successful action into an error.
    }
  };
}
