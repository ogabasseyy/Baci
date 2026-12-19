import { koraMoney } from '@/schemas/kora-money';
import { readPaystackCheckoutCustomerFeeMinor } from './paystack-checkout-customer-fee';

export type SupportedGateway = 'paystack' | 'korapay' | 'juicyway';

export function extractVerifiedGatewayFeeNgn(
  gateway: SupportedGateway,
  gatewayResponse: unknown
): number {
  if (gateway === 'korapay') {
    const fee = koraMoney.safeParse(
      (gatewayResponse as { fee?: unknown } | null)?.fee
    );
    if (!fee.success) throw new Error('Invalid verified Kora processing fee');
    return fee.data;
  }
  if (gateway !== 'paystack') {
    return 0;
  }
  if (!gatewayResponse || typeof gatewayResponse !== 'object') {
    return 0;
  }
  const response = gatewayResponse as Record<string, unknown>;
  const fees = response.fees;
  // Reject non-numeric, non-finite, AND negative values. A negative fee
  // would inflate `gross_amount - gateway_fee - platform_fee` and
  // over-credit the merchant wallet on settlement. Treat as missing → 0.
  if (typeof fees !== 'number' || !Number.isFinite(fees) || fees < 0) {
    return 0;
  }
  return (fees - readPaystackCheckoutCustomerFeeMinor(response)) / 100;
}
