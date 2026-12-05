import { vi } from 'vitest';
import { completeOrderGatewayPayment } from '@/lib/payments/complete-order-gateway-payment';
import type { FinalizeOrderGatewayPaymentArgs } from '@/lib/payments/finalize-order-gateway-payment-types';

// Run the real final balance completion RPC. Carrier, mail and other
// post-payment side effects are outside this disposable database.
vi.mock('@/lib/payments/finalize-order-gateway-payment', () => ({
  finalizeOrderGatewayPayment: async (
    args: FinalizeOrderGatewayPaymentArgs
  ) => {
    const result = await completeOrderGatewayPayment({
      supabase: args.supabase,
      orderId: args.orderId,
      transactionId: args.transaction.id,
      gatewayResponse: args.gatewayResponse ?? null,
      actor: args.actor,
      expectedOutstandingMinor: args.expectedOutstandingMinor,
    });
    if (!result.ok || result.completion.error_code) {
      throw new Error(`Final balance failed: ${JSON.stringify(result)}`);
    }
    const settlement = await args.supabase.rpc(
      'record_merchant_settlement_v2',
      {
        p_merchant_id: args.transaction.merchant_id,
        p_source_type: 'order',
        p_source_id: args.orderId,
        p_gateway: 'piggyvest',
        p_gateway_reference: args.reference,
        p_gross_amount: args.transaction.amount,
        p_gateway_fee: 0,
        p_platform_fee: 0,
        p_description: 'Fixture direct settlement',
        p_metadata: {},
        p_settlement_type: 'direct_to_merchant',
      }
    );
    if (settlement.error) throw new Error(settlement.error.message);
    return { kind: 'completed' };
  },
}));
