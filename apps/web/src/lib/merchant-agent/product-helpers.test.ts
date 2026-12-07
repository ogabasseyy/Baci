import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';

const { purgeMock } = vi.hoisted(() => ({ purgeMock: vi.fn() }));

vi.mock('./cache-purge', () => ({
  reissueMerchantAgentProductCachePurge: purgeMock,
}));

import {
  createMerchantAgentProduct,
  proposeProductStockOrPriceAdjustment,
  searchMerchantProducts,
} from './product-helpers';

const MERCHANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH_A = 'd1111111-1111-4111-8111-111111111111';

interface ProductCtxOptions {
  branchRow?: { id: string; name: string } | null;
  branchError?: { message: string } | null;
}

function makeProductCtx(
  rpcImpl: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: unknown }>,
  productRows: Record<string, unknown>[] = [],
  options: ProductCtxOptions = {}
) {
  const eqCalls: Array<{ table: string; col: string; val: unknown }> = [];
  const limitCalls: number[] = [];
  const rangeCalls: [number, number][] = [];
  const rpcSpy = vi.fn(rpcImpl);

  const from = vi.fn((table: string) => {
    if (table === 'branches') {
      return {
        select: () => ({
          eq: (c1: string, v1: unknown) => {
            eqCalls.push({ table, col: c1, val: v1 });
            return {
              eq: (c2: string, v2: unknown) => {
                eqCalls.push({ table, col: c2, val: v2 });
                return {
                  maybeSingle: async () => ({
                    data:
                      options.branchRow === undefined
                        ? { id: BRANCH_A, name: 'Ikeja Branch A' }
                        : options.branchRow,
                    error: options.branchError ?? null,
                  }),
                };
              },
            };
          },
        }),
      };
    }
    if (table === 'product_offers') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
      };
    }
    const chain = {
      eq: (col: string, val: unknown) => {
        eqCalls.push({ table, col, val });
        return chain;
      },
      neq: () => chain,
      or: () => chain,
      order: () => chain,
      limit: async (n: number) => {
        limitCalls.push(n);
        return { data: productRows.slice(0, n), error: null };
      },
      range: async (fromIdx: number, toIdx: number) => {
        rangeCalls.push([fromIdx, toIdx]);
        return { data: productRows.slice(fromIdx, toIdx + 1), error: null };
      },
    };
    return { select: () => chain };
  });

  const ctx: MerchantAgentAuthContext = {
    supabase: {
      rpc: rpcSpy,
      from,
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: USER_ID,
    merchantId: MERCHANT_ID,
    merchantSlug: 'pilot-store',
    businessName: 'Pilot Store',
    access: {
      merchantId: MERCHANT_ID,
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };

  return { ctx, rpcSpy, eqCalls, limitCalls, rangeCalls };
}

describe('product-helpers inventory modes & boundaries', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
    purgeMock.mockReset();
  });

  it('uses merchant-scoped inventory read for branch-scoped serialized units, missing inventory rows, and multi-variant flags', async () => {
    const prodSimple = 'f1111111-1111-4111-8111-111111111111';
    const prodSerialized = 'f3333333-3333-4333-8333-333333333333';
    const prodSkuMatrix = 'f5555555-5555-4555-8555-555555555555';
    const prodDeleted = 'f6666666-6666-4666-8666-666666666666';

    const { ctx, rpcSpy, eqCalls } = makeProductCtx(
      async () => ({
        data: [
          {
            productId: prodSimple,
            name: 'Count Charger',
            slug: 'count-charger',
            status: 'draft',
            price: 25000,
            stock: 4,
            stockQuantity: 4,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            anchorVariantId: null,
            anchorPolicy: null,
            anchorUpdatedAt: null,
            updatedAt: '2026-11-30T05:00:00Z',
            trackingMode: 'count',
            stockScope: 'merchant_wide',
            availableStock: 4,
            totalMerchantUnits: null,
          },
          {
            productId: prodSerialized,
            name: 'Hidden Anchor Phone',
            slug: 'hidden-anchor-phone',
            status: 'active',
            price: 450000,
            stock: 10,
            stockQuantity: 10,
            manageStock: true,
            hasVariants: false,
            variantModel: 'legacy',
            inventoryTrackingPolicy: 'off',
            anchorVariantId: 'a3333333-3333-4333-8333-333333333333',
            anchorPolicy: 'serialized_strict',
            anchorUpdatedAt: '2026-11-30T05:00:00Z',
            updatedAt: '2026-11-30T05:00:00Z',
            trackingMode: 'serialized_strict',
            stockScope: 'branch',
            availableStock: 3,
            totalMerchantUnits: 5,
          },
          {
            productId: prodSkuMatrix,
            name: 'SKU Matrix Laptop',
            slug: 'sku-matrix-laptop',
            status: 'active',
            price: 850000,
            stock: 4,
            stockQuantity: 4,
            manageStock: true,
            hasVariants: true,
            variantModel: 'sku_matrix',
            inventoryTrackingPolicy: 'off',
            anchorVariantId: null,
            anchorPolicy: null,
            anchorUpdatedAt: null,
            updatedAt: '2026-11-30T05:00:00Z',
            trackingMode: 'count',
            stockScope: 'merchant_wide',
            availableStock: 4,
            totalMerchantUnits: null,
          },
        ],
        error: null,
      }),
      [
        {
          id: prodSimple,
          name: 'Count Charger',
          slug: 'count-charger',
          sku: 'CH1',
          status: 'draft',
          price: 25000,
          images: [],
          low_stock_threshold: 5,
        },
        {
          id: prodSerialized,
          name: 'Hidden Anchor Phone',
          slug: 'hidden-anchor-phone',
          sku: 'PH1',
          status: 'active',
          price: 450000,
          images: [],
          low_stock_threshold: 2,
        },
        {
          id: prodSkuMatrix,
          name: 'SKU Matrix Laptop',
          slug: 'sku-matrix-laptop',
          sku: 'LP1',
          status: 'active',
          price: 850000,
          images: [],
          low_stock_threshold: 2,
        },
        {
          id: prodDeleted,
          name: 'Recently Deleted Item',
          slug: 'deleted-item',
          sku: 'DEL1',
          status: 'active',
          price: 1000,
          images: [],
          low_stock_threshold: 5,
        },
      ]
    );

    const res = await searchMerchantProducts(ctx, { branchId: BRANCH_A });
    expect(res.items).toHaveLength(4);
    expect(
      eqCalls.some(
        (c) =>
          c.table === 'products' &&
          c.col === 'merchant_id' &&
          c.val === MERCHANT_ID
      )
    ).toBe(true);
    expect(rpcSpy).toHaveBeenCalledWith(
      'get_merchant_agent_product_inventory',
      expect.objectContaining({
        p_merchant_id: MERCHANT_ID,
        p_branch_id: BRANCH_A,
      })
    );

    const simple = res.items.find((i) => i.id === prodSimple);
    const serialized = res.items.find((i) => i.id === prodSerialized);
    const matrix = res.items.find((i) => i.id === prodSkuMatrix);
    const missingInv = res.items.find((i) => i.id === prodDeleted);

    expect(simple?.canQuickRestock).toBe(true);
    expect(serialized?.trackingMode).toBe('serialized_strict');
    expect(serialized?.availableStock).toBe(3);
    expect(serialized?.stockScope).toBe('branch');
    expect(serialized?.canQuickRestock).toBe(false);
    expect(serialized?.canQuickPriceEdit).toBe(true);
    expect(matrix?.requiresProductEditor).toBe(true);
    expect(matrix?.canQuickRestock).toBe(false);
    expect(matrix?.canQuickPriceEdit).toBe(false);
    expect(missingInv?.canQuickRestock).toBe(false);
    expect(missingInv?.canQuickPriceEdit).toBe(false);
  });

  it('delegates lowStockOnly searches to the DB-side branch-aware RPC in one round trip and rejects branch lookup errors', async () => {
    const prodLow = 'f1000000-1111-4111-8111-000000000105';
    const { ctx, rpcSpy } = makeProductCtx(async (fn) => {
      if (fn === 'search_merchant_agent_low_stock_products') {
        return {
          data: [
            {
              productId: prodLow,
              name: 'Product 105',
              slug: 'product-105',
              sku: 'SKU-105',
              status: 'active',
              price: 10000,
              images: [],
              hasVariants: false,
              variantModel: 'legacy',
              trackingMode: 'count',
              manageStock: true,
              stockScope: 'merchant_wide',
              availableStock: 2,
              totalMerchantUnits: null,
              lowStockThreshold: 5,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });

    const low = await searchMerchantProducts(ctx, {
      lowStockOnly: true,
      branchId: BRANCH_A,
      query: 'Product',
      limit: 5,
    });
    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(rpcSpy).toHaveBeenCalledWith(
      'search_merchant_agent_low_stock_products',
      {
        p_merchant_id: MERCHANT_ID,
        p_branch_id: BRANCH_A,
        p_query: 'Product',
        p_limit: 5,
      }
    );
    expect(low.items).toHaveLength(1);
    expect(low.items[0]?.name).toBe('Product 105');

    const { ctx: errCtx } = makeProductCtx(
      async () => ({ data: [], error: null }),
      [],
      { branchError: { message: 'db error' } }
    );
    await expect(
      searchMerchantProducts(errCtx, { branchId: BRANCH_A })
    ).rejects.toThrow('Branch lookup failed');
  });

  it('refuses stock-count on hidden-anchor serialized simple product while allowing price-only with anchor snapshot', async () => {
    const prodId = 'f3333333-3333-4333-8333-333333333333';
    const anchorId = 'a3333333-3333-4333-8333-333333333333';
    const { ctx, rpcSpy } = makeProductCtx(async (fn) => {
      if (fn === 'get_merchant_agent_product_inventory') {
        return {
          data: [
            {
              productId: prodId,
              name: 'Hidden Anchor Phone',
              slug: 'hidden-anchor-phone',
              status: 'active',
              price: 450000,
              stock: 10,
              stockQuantity: 10,
              manageStock: true,
              hasVariants: false,
              variantModel: 'legacy',
              inventoryTrackingPolicy: 'off',
              anchorVariantId: anchorId,
              anchorPolicy: 'serialized_strict',
              anchorUpdatedAt: '2026-11-30T05:00:00Z',
              updatedAt: '2026-11-30T05:00:00Z',
              trackingMode: 'serialized_strict',
              stockScope: 'merchant_wide',
              availableStock: 5,
              totalMerchantUnits: 5,
            },
          ],
          error: null,
        };
      }
      return {
        data: {
          approval_id: '88888888-8888-4888-8888-888888888888',
          expires_at: '2026-11-30T08:00:00Z',
        },
        error: null,
      };
    });

    await expect(
      proposeProductStockOrPriceAdjustment(ctx, {
        productId: prodId,
        newStock: 20,
      })
    ).rejects.toThrow('SERIALIZED_INVENTORY_REQUIRES_UNIT_RESTOCK');

    const priceProposal = await proposeProductStockOrPriceAdjustment(ctx, {
      productId: prodId,
      newPrice: 465000,
    });
    expect(priceProposal.toolName).toBe('adjustProductStockOrPrice');
    expect(rpcSpy).toHaveBeenCalledWith(
      'create_merchant_agent_approval',
      expect.objectContaining({
        p_expected_state_json: expect.objectContaining({
          anchor_variant_id: anchorId,
          anchor_policy: 'serialized_strict',
        }),
      })
    );
  });

  it('rejects malformed product-create RPC payload without purging cache and reissues purge on valid replay', async () => {
    const baseReq = {
      idempotencyKey: '44444444-4444-4444-8444-444444444444',
      name: 'USB-C Cable',
      description: '',
      price: 5500,
      stockQuantity: 10,
      manageStock: true,
      lowStockThreshold: 5,
      condition: 'new' as const,
      status: 'draft' as const,
      imageUrls: [],
    };

    const { ctx: badCtx } = makeProductCtx(async () => ({
      data: { outcome: 'created', response: {} },
      error: null,
    }));
    const badRes = await createMerchantAgentProduct(badCtx, baseReq);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.status).toBe(500);
      expect(badRes.code).toBe('PRODUCT_CREATE_FAILED');
    }
    expect(purgeMock).not.toHaveBeenCalled();

    const { ctx: ctxReplay } = makeProductCtx(async () => ({
      data: {
        outcome: 'replay',
        response: {
          productId: 'f7777777-7777-4777-8777-777777777777',
          name: 'USB-C Cable',
          slug: 'usb-c-cable',
          status: 'draft',
          price: 5500,
          stock: 10,
        },
      },
      error: null,
    }));

    const created = await createMerchantAgentProduct(ctxReplay, baseReq);
    expect(created.ok).toBe(true);
    expect(purgeMock).toHaveBeenCalledTimes(1);
  });
});
