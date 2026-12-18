import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  fetchMerchantAgentInventory,
  searchMerchantProducts,
} from './product-read-helpers';

function makeCtx(options: {
  canView?: boolean;
  rpcData?: unknown;
  rpcError?: { message: string } | null;
}): MerchantAgentAuthContext {
  return {
    supabase: {
      rpc: vi.fn(async () => ({
        data: options.rpcData ?? [],
        error: options.rpcError ?? null,
      })),
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            neq: () => ({
              order: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        }),
      })),
    } as unknown as MerchantAgentAuthContext['supabase'],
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

describe('product-read-helpers', () => {
  it('enforces products:view permission and handles empty product ID lists', async () => {
    await expect(
      searchMerchantProducts(makeCtx({ canView: false }), {})
    ).rejects.toThrow('FORBIDDEN_PRODUCTS_VIEW');

    const emptyMap = await fetchMerchantAgentInventory(makeCtx({}), [], null);
    expect(emptyMap.size).toBe(0);
  });

  it('maps RPC inventory rows by productId and throws on RPC errors', async () => {
    const map = await fetchMerchantAgentInventory(
      makeCtx({
        rpcData: [
          {
            productId: 'p-1',
            name: 'Charger',
            slug: 'charger',
            status: 'active',
            price: 5000,
            stock: 4,
            stockQuantity: 4,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            anchorVariantId: null,
            anchorPolicy: null,
            anchorUpdatedAt: null,
            updatedAt: '2026-05-01T00:00:00Z',
            trackingMode: 'count',
            stockScope: 'merchant_wide',
            availableStock: 4,
            totalMerchantUnits: null,
          },
        ],
      }),
      ['p-1'],
      null
    );
    expect(map.get('p-1')?.availableStock).toBe(4);

    await expect(
      fetchMerchantAgentInventory(
        makeCtx({ rpcError: { message: 'db down' } }),
        ['p-1'],
        null
      )
    ).rejects.toThrow('Inventory read failed: db down');
  });
});
