import { isKorapaySupportedCurrency } from '@baci/shared/lib';
import { calculatePlatformFee as calculatePaystackFee } from '@/lib/paystack';
import type { PayForMePaymentContext } from './pay-for-me-gateway-init';

export function isPaystackChargeableForContext(
  context: PayForMePaymentContext
): boolean {
  if (
    context.currency !== 'NGN' ||
    !context.paystack_enabled ||
    !context.paystack_subaccount_code
  ) {
    return false;
  }
  const amountKobo = Math.round(context.outstanding_balance * 100);
  if (amountKobo < 100) return false;
  const fees = calculatePaystackFee(amountKobo);
  const retainedShippingKobo = Math.max(0, context.retained_shipping_kobo);
  return fees.platformFee + retainedShippingKobo < amountKobo;
}

/**
 * Selects the default full-payment gateway when `input.gateway` is omitted,
 * respecting the merchant's actually configured and currency-eligible rails.
 */
export function resolveDefaultPayForMeGateway(
  context: PayForMePaymentContext
): 'paystack' | 'korapay' | 'juicyway' | null {
  if (isPaystackChargeableForContext(context)) {
    return 'paystack';
  }
  if (context.korapay_enabled && isKorapaySupportedCurrency(context.currency)) {
    return 'korapay';
  }
  if (context.currency === 'NGN' && context.juicyway_enabled) {
    return 'juicyway';
  }
  return null;
}
