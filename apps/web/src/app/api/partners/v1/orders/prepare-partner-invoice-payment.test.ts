import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { preparePartnerInvoicePayment } from './prepare-partner-invoice-payment';

vi.mock('@/lib/shipping/shipping-quote-route-proof', () => ({
  createShippingQuoteRouteProof: () => 'fixture',
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock(
  '@/app/api/orders/[id]/ship-on-credit/provision-credit-order-dva',
  () => ({
    provisionCreditOrderDva: () => {
      throw new Error('timeout');
    },
  })
);

it('preserves the latest verified invoice when provisioning throws', async () => {
  const orderId = '20000000-0000-4000-8000-000000000001';
  const tracking = (paid: number) => ({
    data: {
      order_id: orderId,
      partner_order_id: 'fixture',
      shipping_status: 'pending',
      payment_status: 'partially_paid',
      tracking: null,
      invoice_payment: {
        total_minor: 20000,
        amount_paid_minor: paid,
        balance_minor: 20000 - paid,
        balance_due_on_delivery: false,
        account: null,
      },
    },
  });
  const rpc = vi
    .fn()
    .mockResolvedValueOnce(tracking(5000))
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce(tracking(10000));
  expect(
    await preparePartnerInvoicePayment({
      db: { rpc } as unknown as SupabaseClient,
      orderId,
      merchantId: 'fixture-paystack',
      connectionId: 'fixture',
      requestId: 'fixture',
      recipient: { name: 'Fixture', email: 'fixture@example.invalid' },
    })
  ).toEqual(tracking(10000).data.invoice_payment);
});
