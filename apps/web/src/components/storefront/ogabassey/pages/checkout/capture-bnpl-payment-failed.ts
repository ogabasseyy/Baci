import {
  CHECKOUT_FUNNEL_EVENTS,
  buildCheckoutFunnelProperties,
} from '@baci/shared/contracts';
import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import { isNativeOwnedBnplAttribution } from './is-native-owned-bnpl-attribution';

interface BnplPaymentFailed {
  orderId: string;
  orderNumber?: string;
  paymentMethod: string;
  reason: string;
  reference?: string;
  value?: number;
  currency?: string;
}

export function captureBnplPaymentFailed({
  orderId,
  orderNumber,
  paymentMethod,
  reason,
  reference,
  value,
  currency,
}: BnplPaymentFailed) {
  // Inside a native BNPL WebView or external-browser native handoff the native
  // shell owns attribution: emitting here would double-attribute or misclassify.
  if (isNativeOwnedBnplAttribution(orderId)) {
    return;
  }
  captureClientEvent(
    CHECKOUT_FUNNEL_EVENTS.paymentFailed,
    buildCheckoutFunnelProperties({
      channel: 'web',
      ...(currency ? { currency } : {}),
      orderId,
      orderNumber,
      paymentIntent: 'installments',
      paymentMethod,
      reason,
      reference,
      source: 'web_checkout',
      total: value,
    })
  );
}
