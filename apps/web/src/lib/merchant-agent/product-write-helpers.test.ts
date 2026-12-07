import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';

const {
  fetchInventoryMock,
  hasActiveConditionOfferMock,
  createApprovalMock,
  purgeMock,
} = vi.hoisted(() => ({
  fetchInventoryMock: vi.fn(),
  hasActiveConditionOfferMock: vi.fn(),
  createApprovalMock: vi.fn(),
  purgeMock: vi.fn(),
}));

vi.mock('./product-read-helpers', () => ({
  fetchMerchantAgentInventory: fetchInventoryMock,
  hasActiveConditionOffer: hasActiveConditionOfferMock,
}));

vi.mock('./approval-create', () => ({
  createMerchantAgentApproval: createApprovalMock,
}));

vi.mock('./cache-purge', () => ({
  reissueMerchantAgentProductCachePurge: purgeMock,
}));

import {
  createMerchantAgentProduct,
  proposeProductStockOrPriceAdjustment,
} from './product-write-helpers';

function makeCtx(
  rpcImpl: () => Promise<{ data: unknown; error: unknown }> = async () => ({
    data: null,
    error: null,
  }),
  canEdit = true
): MerchantAgentAuthContext {
  return {
    supabase: {
      rpc: vi.fn(rpcImpl),
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: '22222222-2222-4222-8222-222222222222',
      role: canEdit ? 'owner' : 'viewer',
      isOwner: canEdit,
      isStaff: !canEdit,
      permissions: canEdit ? { full_access: { all: true } } : {},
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

describe('product-write-helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
    createApprovalMock.mockResolvedValue({ approvalId: 'ap-prod-1' });
    hasActiveConditionOfferMock.mockResolvedValue(false);
  });

  it('derives newStock from fresh current inventory when stockDelta is supplied', async () => {
    fetchInventoryMock.mockResolvedValueOnce(
      new Map([
        [
          'p-1',
          {
            productId: 'p-1',
            name: 'Charger',
            price: 5000,
            stock: 3,
            stockQuantity: 3,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            trackingMode: 'count',
            updatedAt: '2026-05-01T00:00:00Z',
          },
        ],
      ])
    );

    const res = await proposeProductStockOrPriceAdjustment(makeCtx(), {
      productId: 'p-1',
      stockDelta: 5,
    });
    expect(res).toEqual({ approvalId: 'ap-prod-1' });
    expect(createApprovalMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        args: { productId: 'p-1', newStock: 8 },
      })
    );

    fetchInventoryMock.mockResolvedValueOnce(
      new Map([
        [
          'p-legacy',
          {
            productId: 'p-legacy',
            name: 'Legacy Stock Cable',
            price: 2500,
            stock: 10,
            stockQuantity: 0,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            trackingMode: 'count',
            updatedAt: '2026-05-01T00:00:00Z',
          },
        ],
      ])
    );

    await proposeProductStockOrPriceAdjustment(makeCtx(), {
      productId: 'p-legacy',
      stockDelta: 5,
    });
    expect(createApprovalMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        args: { productId: 'p-legacy', newStock: 15 },
        expectedState: expect.objectContaining({ stock_quantity: 10 }),
        displayedDiff: [
          { label: 'Stock', before: '10 units', after: '15 units' },
        ],
      })
    );

    fetchInventoryMock.mockResolvedValueOnce(
      new Map([
        [
          'p-offer',
          {
            productId: 'p-offer',
            name: 'Refurbished Phone',
            price: 50000,
            stock: 3,
            stockQuantity: 3,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            trackingMode: 'count',
            updatedAt: '2026-05-01T00:00:00Z',
          },
        ],
      ])
    );
    hasActiveConditionOfferMock.mockResolvedValueOnce(true);
    await expect(
      proposeProductStockOrPriceAdjustment(makeCtx(), {
        productId: 'p-offer',
        newPrice: 48000,
      })
    ).rejects.toThrow('CONDITION_OFFER_REQUIRES_PRODUCT_EDITOR');
  });

  it('maps 23505 unique violations to 409 and reissues cache purge on replay', async () => {
    const request = {
      idempotencyKey: '33333333-3333-4333-8333-333333333333',
      name: 'Cable',
      description: 'USB-C',
      price: 2000,
      stockQuantity: 10,
      manageStock: true,
      lowStockThreshold: 2,
      condition: 'new' as const,
      status: 'draft' as const,
      imageUrls: [],
    };

    const dup = await createMerchantAgentProduct(
      makeCtx(async () => ({
        data: null,
        error: { code: '23505', message: 'duplicate key value' },
      })),
      request
    );
    expect(dup).toMatchObject({ ok: false, status: 409, code: '23505' });

    const replayed = await createMerchantAgentProduct(
      makeCtx(async () => ({
        data: {
          outcome: 'replay',
          response: {
            productId: '44444444-4444-4444-8444-444444444444',
            name: 'Cable',
            slug: 'cable',
            status: 'draft',
            price: 2000,
            stock: 10,
          },
        },
        error: null,
      })),
      request
    );
    expect(replayed).toMatchObject({ ok: true });
    expect(purgeMock).toHaveBeenCalledTimes(1);
  });
});
