import {
  CHECKOUT_FUNNEL_EVENTS,
  buildCheckoutFunnelProperties,
} from '@baci/shared/contracts';
import { captureCheckoutFunnelEventOnce } from '@/lib/posthog/capture-checkout-funnel-event';
import { isNativeOwnedBnplAttribution } from './is-native-owned-bnpl-attribution';

interface BnplPaymentCompleted {
  orderId: string;
  orderNumber?: string;
  paymentMethod: string;
  reference?: string;
  value?: number;
  currency?: string;
}

export function captureBnplPaymentCompleted({
  orderId,
  orderNumber,
  paymentMethod,
  reference,
  value,
  currency,
}: BnplPaymentCompleted) {
  // Inside a native BNPL WebView or an external-browser native handoff, the
  // native shell owns conversion attribution (with native-verified outcomes):
  // emitting here would double-attribute or misclassify mobile conversions as web.
  if (isNativeOwnedBnplAttribution(orderId)) {
    return;
  }
  captureCheckoutFunnelEventOnce(
    CHECKOUT_FUNNEL_EVENTS.paymentCompleted,
    orderId,
    buildCheckoutFunnelProperties({
      channel: 'web',
      ...(currency ? { currency } : {}),
      orderId,
      orderNumber,
      paymentIntent:
        paymentMethod === 'credpal' ||
        paymentMethod === 'credit_direct' ||
        paymentMethod === 'klump'
          ? 'installments'
          : undefined,
      paymentMethod,
      paymentStatus: 'paid',
      reference,
      source: 'web_checkout',
      total: value,
    })
  );
}
