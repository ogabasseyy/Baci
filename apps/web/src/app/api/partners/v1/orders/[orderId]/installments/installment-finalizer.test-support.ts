import { expect, vi } from 'vitest';
import { completeOrderGatewayPayment } from '@/lib/payments/complete-order-gateway-payment';
import type { FinalizeOrderGatewayPaymentArgs } from '@/lib/payments/finalize-order-gateway-payment-types';
import { fixtureSql } from '../../../partner-lifecycle-db.test-support';

let simulateRollback = Boolean(process.env.BACI_FIXTURE_EVEN_INSTALLMENTS);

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
    if (simulateRollback) {
      simulateRollback = false;
      // Inventory compensation restores the status pair, leaving the money committed.
      fixtureSql(`UPDATE public.orders SET payment_status = 'partially_paid',
        shipping_status = 'delivered' WHERE id = '${args.orderId}' AND payment_status = 'paid'`);
      return { kind: 'inventory_failed' };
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

export function verifyRollbackRetry(orderId: string) {
  expect(
    fixtureSql(`
        SELECT o.payment_status, o.amount_paid = o.total, r.status, r.attempts, t.status
        FROM public.orders o JOIN public.piggyvest_order_account_requests r ON r.order_id = o.id
        JOIN public.transactions t ON t.order_id = o.id AND t.gateway_reference = r.received_reference
        WHERE o.id = '${orderId}' AND r.received_reference = 'fixture-balance-pvb';
        UPDATE public.piggyvest_order_account_requests SET next_attempt_at = now()
        WHERE order_id = '${orderId}' AND status = 'received';
      `)
  ).toBe('partially_paid|t|received|1|completed');
  // A fully funded order alone is insufficient evidence for a replay.
  expect(
    fixtureSql(`
        BEGIN;
        SET LOCAL request.jwt.claims = '{"role":"service_role"}';
        UPDATE public.transactions SET metadata = metadata - 'piggyvest_order_account_request_id'
        WHERE order_id = '${orderId}' AND gateway_reference = 'fixture-balance-pvb';
        SELECT public.apply_partner_piggyvest_installment(id)
        FROM public.piggyvest_order_account_requests
        WHERE order_id = '${orderId}' AND received_reference = 'fixture-balance-pvb';
        ROLLBACK;
      `)
  ).toBe('review');
}

export function verifyInstallmentValidity(
  orderId: string,
  amountMinor: number,
  status: 'requested' | 'active'
) {
  expect(
    fixtureSql(`
    BEGIN;
    UPDATE public.orders SET payment_status = 'partially_paid', amount_paid = 1 WHERE id = '${orderId}';
    SELECT status FROM public.piggyvest_order_account_requests WHERE order_id = '${orderId}';
    UPDATE public.orders SET amount_paid = total - ${amountMinor} / 100.0 WHERE id = '${orderId}';
    SELECT status FROM public.piggyvest_order_account_requests WHERE order_id = '${orderId}';
    UPDATE public.orders SET amount_paid = amount_paid + 0.01 WHERE id = '${orderId}';
    SELECT status FROM public.piggyvest_order_account_requests WHERE order_id = '${orderId}';
    ROLLBACK;
  `)
  ).toBe(`${status}\n${status}\nsuperseded`);
}
