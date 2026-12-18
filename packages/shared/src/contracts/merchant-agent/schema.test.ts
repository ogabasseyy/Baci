import { describe, expect, it } from 'vitest';
import {
  adjustProductStockOrPriceInputSchema,
  agentNavigateParamsSchema,
  agentNavigateTargetSchema,
  agentScreenContextSchema,
  createAgentProductRequestSchema,
  createManualOrderRequestSchema,
  dailyBriefingOutputSchema,
  executeApprovalRequestSchema,
  MERCHANT_AGENT_CONTRACT_VERSION,
  productListOutputSchema,
  resolveAgentNavigateHref,
} from './index';

const SAMPLE_UUID = '11111111-1111-4111-8111-111111111111';

describe('merchant-agent shared contracts', () => {
  it('validates screen context with optional branch, entity, and timezone offset', () => {
    const parsed = agentScreenContextSchema.parse({
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      surface: 'mobile-admin',
      screen: 'order_detail',
      entityId: SAMPLE_UUID,
      entityLabel: 'ORD-001',
      branchId: null,
      timezoneOffsetMinutes: -60,
    });
    expect(parsed.screen).toBe('order_detail');
    expect(parsed.entityId).toBe(SAMPLE_UUID);
    expect(parsed.timezoneOffsetMinutes).toBe(-60);
  });

  it('rejects executeApprovalRequest with unknown fields (strict)', () => {
    const result = executeApprovalRequestSchema.safeParse({
      idempotencyKey: SAMPLE_UUID,
      newPrice: 1,
    });
    expect(result.success).toBe(false);
  });

  it('enforces simple-product-only adjustProductStockOrPriceInputSchema', () => {
    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: SAMPLE_UUID,
        newPrice: 25000,
      }).success
    ).toBe(true);

    // Rejects variantId in Phase 1
    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: SAMPLE_UUID,
        variantId: SAMPLE_UUID,
        newStock: 5,
      }).success
    ).toBe(false);

    // Rejects empty adjustment
    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: SAMPLE_UUID,
      }).success
    ).toBe(false);
  });

  it('validates per-section RBAC and scope labels on dailyBriefingOutputSchema', () => {
    const parsed = dailyBriefingOutputSchema.parse({
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      currency: 'NGN',
      generatedAt: '2026-11-30T07:00:00.000Z',
      orders: {
        authorized: true,
        scope: 'branch',
        branchName: 'Ikeja',
        totalCount: 12,
      },
      failedCheckouts: {
        authorized: true,
        scope: 'branch',
        count: 2,
        totalAtRisk: 45000,
      },
      revenue: { authorized: false, scope: 'merchant_wide' },
      lowStock: {
        authorized: true,
        scope: 'merchant_wide',
        count: 4,
        threshold: 5,
      },
    });
    expect(parsed.orders.scope).toBe('branch');
    expect(parsed.revenue.authorized).toBe(false);
  });

  it('validates trackingMode and branch/merchant_wide stock scope on productListOutputSchema', () => {
    const parsed = productListOutputSchema.parse({
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      scope: 'branch',
      branchName: 'Ikeja',
      query: 'iphone',
      lowStockOnly: false,
      items: [
        {
          id: SAMPLE_UUID,
          name: 'iPhone 16',
          slug: 'iphone-16',
          sku: 'IP16',
          status: 'active',
          price: 950000,
          currency: 'NGN',
          imageUrl: null,
          hasVariants: false,
          variantModel: 'legacy',
          trackingMode: 'serialized_strict',
          manageStock: true,
          stockScope: 'branch',
          availableStock: 3,
          totalMerchantUnits: 5,
          lowStockThreshold: 2,
          canQuickRestock: false,
          canQuickPriceEdit: true,
          requiresProductEditor: false,
        },
      ],
    });
    expect(parsed.items[0]?.availableStock).toBe(3);
  });

  it('validates manual order and product creation requests strictly', () => {
    // Arrange
    const validOrderPayload = {
      idempotencyKey: SAMPLE_UUID,
      customerName: 'Ada Obi',
      paymentStatus: 'unpaid' as const,
      items: [{ name: 'Charger', quantity: 2, price: 15000 }],
    };
    const invalidOrderPayload = {
      ...validOrderPayload,
      unexpectedField: 'blocked',
    };
    const validProductPayload = {
      idempotencyKey: SAMPLE_UUID,
      name: 'USB-C Cable',
      price: 5500,
      stockQuantity: 10,
      imageUrls: [
        'https://example.supabase.co/storage/v1/object/public/images/a.jpg',
      ],
    };
    const invalidProductPayload = {
      ...validProductPayload,
      unexpectedField: true,
    };

    // Act
    const validOrderResult =
      createManualOrderRequestSchema.safeParse(validOrderPayload);
    const invalidOrderResult =
      createManualOrderRequestSchema.safeParse(invalidOrderPayload);
    const validProductResult =
      createAgentProductRequestSchema.safeParse(validProductPayload);
    const invalidProductResult = createAgentProductRequestSchema.safeParse(
      invalidProductPayload
    );

    // Assert
    expect(validOrderResult.success).toBe(true);
    expect(invalidOrderResult.success).toBe(false);
    expect(validProductResult.success).toBe(true);
    expect(invalidProductResult.success).toBe(false);
  });

  it('requires a UUID entityId for parameterized navigation routes while allowing tab routes without one', () => {
    expect(
      agentNavigateTargetSchema.safeParse({
        route: '/(admin)/(tabs)/orders',
        label: 'View orders',
      }).success
    ).toBe(true);

    expect(
      agentNavigateTargetSchema.safeParse({
        route: '/(admin)/order/[id]',
        label: 'Open order',
      }).success
    ).toBe(false);

    expect(
      agentNavigateParamsSchema.safeParse({
        route: '/(admin)/product/[id]',
        entityId: '../../settings',
      }).success
    ).toBe(false);

    expect(
      resolveAgentNavigateHref({
        route: '/(admin)/order/[id]',
        entityId: SAMPLE_UUID,
      })
    ).toBe(`/(admin)/order/${SAMPLE_UUID}`);

    expect(
      resolveAgentNavigateHref({
        route: '/(admin)/order/[id]',
      })
    ).toBeNull();
  });
});
