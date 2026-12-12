import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadPaymentAccounts: vi.fn(),
  loadTransactions: vi.fn(),
  fetchDeliveryFlag: vi.fn(),
  fetchCanCancelFlag: vi.fn(),
  fetchInventoryProof: vi.fn(),
  fetchLedgerCredit: vi.fn(),
  requiresLedgerCredit: vi.fn(),
}));

vi.mock('@/lib/storefront-customer-payment-accounts', () => ({
  loadStorefrontCustomerPaymentAccounts: mocks.loadPaymentAccounts,
}));
vi.mock('@/lib/storefront-customer-transactions', () => ({
  loadStorefrontCustomerTransactions: mocks.loadTransactions,
}));
vi.mock('./fetch-authenticated-delivery-flag', () => ({
  fetchAuthenticatedDeliveryFlag: mocks.fetchDeliveryFlag,
}));
vi.mock('./fetch-customer-can-cancel-flag', () => ({
  fetchCustomerCanCancelFlag: mocks.fetchCanCancelFlag,
}));
vi.mock('./fetch-inventory-proof', () => ({
  fetchOrderInventoryProof: mocks.fetchInventoryProof,
}));
vi.mock('./fetch-storefront-order-ledger-credit', () => ({
  fetchStorefrontOrderLedgerCredit: mocks.fetchLedgerCredit,
  requiresStorefrontOrderLedgerCredit: mocks.requiresLedgerCredit,
}));

import { buildAuthenticatedOrderResponse } from './load-authenticated-order-extras';

function makeSupabase(
  itemsData: unknown[] | null = [],
  itemsError: unknown = null
) {
  const eq = vi.fn().mockResolvedValue({ data: itemsData, error: itemsError });
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return {
    client: { from } as unknown as SupabaseClient,
    from,
    select,
    eq,
  };
}

describe('buildAuthenticatedOrderResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadPaymentAccounts.mockResolvedValue({ data: [], error: null });
    mocks.loadTransactions.mockResolvedValue({ data: [], error: null });
    mocks.fetchDeliveryFlag.mockResolvedValue(true);
    mocks.fetchCanCancelFlag.mockResolvedValue(true);
    mocks.fetchInventoryProof.mockResolvedValue(true);
    mocks.requiresLedgerCredit.mockReturnValue(false);
  });

  it('builds the sanitized authenticated order projection with can_cancel and mapped items', async () => {
    const { client } = makeSupabase([
      {
        id: 'item-1',
        product_id: 'prod-1',
        condition: 'new',
        image_url: '/img.png',
        variant_name: 'Black',
        product_name: 'Phone',
        quantity: 1,
        price: 150000,
        products: {
          slug: 'phone',
          gtin: '123456',
          category: 'Phones',
          categories: { name: 'Phones', slug: 'phones' },
        },
      },
    ]);

    const result = await buildAuthenticatedOrderResponse({
      supabase: client,
      order: {
        id: 'order-1',
        merchant_id: 'merchant-1',
        customer_id: 'customer-1',
        order_number: 'ORD-100',
        shipping_fee: 2500,
        payment_status: 'unpaid',
        payment_method: 'oxygen',
        order_payment_accounts: [{ id: 'ignored' }],
      },
      token: 'tok-1',
      email: 'ada@example.test',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toMatchObject({
      id: 'order-1',
      short_id: 'ORD-100',
      shipping_cost: 2500,
      can_cancel: true,
      notification_delivered: true,
      inventory_confirmed: true,
      wallet_ledger_used: 0,
      savings_ledger_used: 0,
      wallet_reversal_completed: false,
      wallet_reversed_credit: 0,
      virtual_account: null,
    });
    expect(result.payload.items).toEqual([
      expect.objectContaining({
        id: 'item-1',
        product_id: 'prod-1',
        product_name: 'Phone',
        product_slug: 'phone',
        category_slug: 'phones',
        gtin: '123456',
        variant_name: 'Black',
        quantity: 1,
        price: 150000,
      }),
    ]);
    expect(result.payload.customer_id).toBeUndefined();
    expect(result.payload.order_payment_accounts).toBeUndefined();
    expect(mocks.loadTransactions).not.toHaveBeenCalled();
  });

  it('returns 500 when loading customer payment accounts fails', async () => {
    mocks.loadPaymentAccounts.mockResolvedValue({
      data: [],
      error: { message: 'db failure' },
    });
    const { client } = makeSupabase();

    const result = await buildAuthenticatedOrderResponse({
      supabase: client,
      order: {
        id: 'order-1',
        merchant_id: 'merchant-1',
        order_number: 'ORD-100',
        shipping_fee: 0,
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      error: 'Failed to fetch payment accounts',
    });
  });

  it('returns 500 when store credit verification fails and queries transactions for paid orders', async () => {
    mocks.requiresLedgerCredit.mockReturnValue(true);
    mocks.fetchLedgerCredit.mockResolvedValue({ ok: false });
    const { client } = makeSupabase();

    const result = await buildAuthenticatedOrderResponse({
      supabase: client,
      order: {
        id: 'order-2',
        merchant_id: 'merchant-1',
        customer_id: 'customer-1',
        order_number: 'ORD-200',
        shipping_fee: 0,
        payment_status: 'paid',
        payment_method: 'paystack',
      },
    });

    expect(mocks.loadTransactions).toHaveBeenCalledWith(client, ['order-2']);
    expect(result).toEqual({
      ok: false,
      status: 500,
      error: 'Failed to verify order store credit',
    });
  });
});
