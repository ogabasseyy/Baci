import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import type { MyCoverPolicy } from '@/lib/mycover';
import type { BaseMerchantPolicyRow } from './insurance-purchase-persistence';

export const basePolicyRow: BaseMerchantPolicyRow = {
  order_id: 'order-1',
  order_item_id: 'item-1',
  customer_id: 'cust-1',
  merchant_id: 'merch-1',
  mycover_product_id: 'prod-mc-1',
  mycover_reference_id: 'baci-merch-order-1-item-1',
  coverage_amount: 500_000,
  policy_type: 'gadget',
  provider_name: 'Sovereign Trust Insurance Plc',
  customer_name: 'Ada Lovelace',
  customer_email: 'ada@example.com',
  customer_phone: '+2348000000000',
  items_insured: { product_name: 'iPhone 15' },
  source: 'merchant_confirm',
};

export const issuedPolicy: MyCoverPolicy = {
  id: 'mc-pol-1',
  policy_number: 'MC-POL-100',
  purchase_id: 'mc-pur-1',
  customer_id: 'mc-cust-1',
  amount: '25000',
  is_active: true,
  certificate_url: 'https://mycover.ai/cert.pdf',
  start_date: '2026-01-01T00:00:00Z',
  expiration_date: '2027-01-01T00:00:00Z',
  product_id: 'prod-mc-1',
  provider_id: 'prov-1',
};

export function makeClaimSupabase(options: {
  legacyRows?: unknown[];
  failedRows?: unknown[];
  failedError?: { code?: string; message: string } | null;
  insertError?: { code?: string; message: string } | null;
  conflictRows?: unknown[];
  reclaimRows?: unknown[];
  failedReclaimRows?: unknown[];
  failedReclaimError?: { code?: string; message: string } | null;
}) {
  const insert = vi
    .fn()
    .mockResolvedValue({ error: options.insertError ?? null });
  const eqStatus = vi.fn().mockResolvedValue({ error: null });
  let updateTarget: 'processing' | 'failed' | null = null;
  const selectReclaim = vi.fn().mockImplementation(() => {
    if (updateTarget === 'failed') {
      return Promise.resolve({
        data: options.failedReclaimRows ?? [{ id: 'failed-row-1' }],
        error: options.failedReclaimError ?? null,
      });
    }
    return Promise.resolve({
      data: options.reclaimRows ?? [{ id: 'stale-row-1' }],
      error: null,
    });
  });
  const updateChain = {
    eq: vi.fn((col: string, val: unknown) => {
      if (col === 'status' && val === 'failed') {
        updateTarget = 'failed';
        return updateChain;
      }
      if (col === 'status' && val === 'processing') {
        updateTarget = 'processing';
        return !options.reclaimRows ? eqStatus(col, val) : updateChain;
      }
      return updateChain;
    }),
    is: vi.fn(() => updateChain),
    select: selectReclaim,
  };
  const update = vi.fn(() => {
    updateTarget = null;
    return updateChain;
  });

  const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

  const supabase = {
    rpc,
    from: vi.fn(() => {
      const selectState = { isLegacy: false, isFailed: false };
      const selectChain = {
        eq: (col: string, val: unknown) => {
          if (col === 'status' && val === 'failed') {
            selectState.isFailed = true;
          }
          return selectChain;
        },
        is: (_col: string, val: unknown) => {
          if (val === null) selectState.isLegacy = true;
          return selectChain;
        },
        in: () => selectChain,
        limit: vi.fn().mockImplementation(() => {
          if (selectState.isLegacy) {
            return Promise.resolve({
              data: options.legacyRows ?? [],
              error: null,
            });
          }
          if (selectState.isFailed) {
            return Promise.resolve({
              data: options.failedRows ?? [],
              error: options.failedError ?? null,
            });
          }
          return Promise.resolve({
            data: options.conflictRows ?? [],
            error: null,
          });
        }),
      };
      return {
        insert,
        update,
        select: () => selectChain,
      };
    }),
  } as unknown as SupabaseClient;

  return { supabase, insert, update, eqStatus, rpc };
}
