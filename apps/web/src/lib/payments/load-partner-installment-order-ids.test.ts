import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { loadPartnerInstallmentOrderIds } from './load-partner-installment-order-ids';

const orders = { source: 'partner', payment_method: 'invoice' };
function setup() {
  const rpc = vi.fn();
  return { rpc, db: { rpc } as unknown as SupabaseClient };
}

it('skips unrelated payments and missing order details without querying', async () => {
  const { db, rpc } = setup();
  const result = await loadPartnerInstallmentOrderIds(db, [
    { order_id: 'store', orders: { ...orders, source: 'storefront' } },
    { order_id: 'card', orders: { ...orders, payment_method: 'card' } },
    { order_id: 'missing', orders: null },
    { order_id: null, orders },
  ]);
  expect(rpc).not.toHaveBeenCalled();
  expect(result).toEqual({ ids: new Set(), error: null });
});

it('deduplicates candidates and returns only database-confirmed credit orders', async () => {
  const { db, rpc } = setup();
  rpc.mockResolvedValue({ data: ['credit'], error: null });
  const rows = ['credit', 'other', 'credit'].map((order_id) => ({
    order_id,
    orders,
  }));
  const result = await loadPartnerInstallmentOrderIds(db, rows);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('partner_installment_order_ids', {
    p_order_ids: ['credit', 'other'],
  });
  expect(result.ids).toEqual(new Set(['credit']));
});

it('surfaces lookup errors without granting installment eligibility', async () => {
  const { db, rpc } = setup();
  const error = { code: '42501' };
  rpc.mockResolvedValue({ data: null, error });
  expect(
    await loadPartnerInstallmentOrderIds(db, [{ order_id: 'credit', orders }])
  ).toEqual({ ids: new Set(), error });
});
