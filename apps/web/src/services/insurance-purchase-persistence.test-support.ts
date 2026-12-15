import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import type { MyCoverPolicy } from '@/lib/mycover';
import type { BaseMerchantPolicyRow } from './insurance-purchase-persistence';

export const basePolicyRow: BaseMerchantPolicyRow = {
  order_id: 'order-1',
  order_item_id: 'item-1',
  customer_id: 'cust-1',
  merchant_id: 'merch-1',
  mycover_product_id: 'prod-1',
  mycover_reference_id: 'baci-merch-order-1-item-1',
  coverage_amount: 500_000,
  policy_type: 'gadget',
  provider_name: 'Sovereign Trust Insurance Plc',
  customer_name: 'Ada Lovelace',
  customer_email: 'ada@example.com',
  customer_phone: '+2348012345678',
  items_insured: {
    item_id: 'item-1',
    product_name: 'iPhone 15 Pro',
  },
  source: 'merchant_confirm',
};

export const activePolicy: MyCoverPolicy = {
  id: 'pol-1',
  policy_number: 'MC-100',
  purchase_id: 'purch-1',
  customer_id: 'mc-cust-1',
  amount: '25000',
  is_active: true,
  certificate_url: 'https://mycover.ai/cert.pdf',
  start_date: '2026-01-01T00:00:00Z',
  expiration_date: '2027-01-01T00:00:00Z',
  product_id: 'prod-1',
  provider_id: 'prov-1',
};

export function makeInsertSupabase(result: {
  error: { message: string } | null;
}) {
  const insert = vi.fn().mockResolvedValue(result);
  const eqStatus = vi.fn().mockResolvedValue({ error: null });
  const updateChain: Record<string, unknown> = {
    eq: vi.fn((col: string) =>
      col === 'status' ? eqStatus(col) : updateChain
    ),
  };
  const update = vi.fn(() => updateChain);
  const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
  return {
    insert,
    update,
    eqStatus,
    rpc,
    supabase: {
      from: vi.fn(() => ({ insert, update })),
      rpc,
    } as unknown as SupabaseClient,
  };
}

export function makeDuplicateUpdateSupabase(rows: unknown[]) {
  const select = vi.fn().mockResolvedValue({ data: rows, error: null });
  const inFn = vi.fn(() => ({ select }));
  const eqSource = vi.fn(() => ({ in: inFn }));
  const eqMerchant = vi.fn(() => ({ eq: eqSource }));
  const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
  const eqRef = vi.fn(() => ({ eq: eqOrder }));
  const update = vi.fn(() => ({ eq: eqRef }));
  const insert = vi
    .fn()
    .mockResolvedValue({ error: { code: '23505', message: 'duplicate' } });
  return {
    supabase: {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient,
    update,
    eqRef,
    inFn,
  };
}
