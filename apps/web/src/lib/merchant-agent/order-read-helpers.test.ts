import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  getMerchantOrderDetails,
  listMerchantOrders,
} from './order-read-helpers';

function makeCtx(options: {
  canView?: boolean;
  ordersData?: unknown[];
  orderRow?: unknown;
  itemsData?: unknown[];
  branchRow?: { id: string; name: string } | null;
}): MerchantAgentAuthContext {
  const from = vi.fn((table: string) => {
    if (table === 'branches') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options.branchRow ?? null,
                error: null,
              }),
            }),
          }),
        }),
      };
    }
    if (table === 'order_items') {
      return {
        select: () => ({
          eq: async () => ({ data: options.itemsData ?? [], error: null }),
        }),
      };
    }
    const chain = {
      select: () => chain,
      eq: () => chain,
      or: () => chain,
      order: () => chain,
      limit: async () => ({ data: options.ordersData ?? [], error: null }),
      maybeSingle: async () => ({
        data: options.orderRow ?? null,
        error: null,
      }),
    };
    return chain;
  });

  return {
    supabase: { from } as unknown as MerchantAgentAuthContext['supabase'],
    userId: 'u-1',
    merchantId: 'm-1',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: 'm-1',
      role: options.canView === false ? 'viewer' : 'owner',
      isOwner: options.canView !== false,
      isStaff: options.canView === false,
      permissions:
        options.canView === false ? {} : { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
}

describe('order-read-helpers', () => {
  it('enforces orders:view permission and rejects missing branches', async () => {
    await expect(
      listMerchantOrders(makeCtx({ canView: false }), {})
    ).rejects.toThrow('FORBIDDEN_ORDERS_VIEW');

    await expect(
      listMerchantOrders(makeCtx({ branchRow: null }), {
        branchId: '11111111-1111-4111-8111-111111111111',
      })
    ).rejects.toThrow('BRANCH_NOT_FOUND');
  });

  it('throws ORDER_NOT_FOUND when getMerchantOrderDetails finds no owned row', async () => {
    await expect(
      getMerchantOrderDetails(
        makeCtx({ orderRow: null }),
        '11111111-1111-4111-8111-111111111111'
      )
    ).rejects.toThrow('ORDER_NOT_FOUND');
  });
});
