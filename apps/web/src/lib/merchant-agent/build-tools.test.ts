import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import { buildMerchantAgentTools } from './build-tools';

function makeStaffCtx(
  permissions: Record<string, Record<string, boolean>>,
  isOwner = false
): MerchantAgentAuthContext {
  return {
    supabase: {} as MerchantAgentAuthContext['supabase'],
    userId: '22222222-2222-4222-8222-222222222222',
    merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    merchantSlug: 'pilot-store',
    businessName: 'Pilot Store',
    access: {
      merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      role: isOwner ? 'owner' : 'staff',
      isOwner,
      isStaff: !isOwner,
      permissions,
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

describe('buildMerchantAgentTools RBAC filtering', () => {
  it('exposes only navigateToScreen to restricted blog_manager', () => {
    const tools = buildMerchantAgentTools(
      makeStaffCtx({ marketing: { view: true } }),
      undefined,
      { onSideEffectStarted: vi.fn() }
    );
    expect(Object.keys(tools)).toEqual(['navigateToScreen']);
  });

  it('grants exact scoped tools for sales_rep and exposes zero direct mutating tools for owner', () => {
    const salesTools = buildMerchantAgentTools(
      makeStaffCtx({
        orders: { view: true, edit: true, create: true },
        products: { view: true, manage_inventory: true },
      }),
      undefined,
      { onSideEffectStarted: vi.fn() }
    );

    expect(Object.keys(salesTools)).toContain('listOrders');
    expect(Object.keys(salesTools)).toContain('proposeOrderStatusUpdate');
    expect(Object.keys(salesTools)).toContain('prepareManualOrderDraft');
    expect(Object.keys(salesTools)).toContain(
      'proposeProductStockOrPriceAdjustment'
    );
    expect(Object.keys(salesTools)).not.toContain('proposeSelfFulfillOrder');
    expect(Object.keys(salesTools)).not.toContain('prepareProductDraft');

    const ownerTools = buildMerchantAgentTools(
      makeStaffCtx({ full_access: { all: true } }, true),
      undefined,
      { onSideEffectStarted: vi.fn() }
    );

    // Every write tool must be either `propose*` (Tier 2 approval) or `prepare*` (Tier 3 draft)
    for (const toolName of Object.keys(ownerTools)) {
      expect(toolName).not.toMatch(/^(create|update|delete|send|execute)/);
    }
  });

  it('requires view permission before exposing order or product proposal tools', () => {
    const blindEditTools = buildMerchantAgentTools(
      makeStaffCtx({
        orders: { edit: true, fulfill: true },
        products: { edit: true, manage_inventory: true },
      }),
      undefined,
      { onSideEffectStarted: vi.fn() }
    );

    expect(Object.keys(blindEditTools)).not.toContain(
      'proposeOrderStatusUpdate'
    );
    expect(Object.keys(blindEditTools)).not.toContain('proposePaymentReminder');
    expect(Object.keys(blindEditTools)).not.toContain(
      'proposeSelfFulfillOrder'
    );
    expect(Object.keys(blindEditTools)).not.toContain(
      'proposeProductStockOrPriceAdjustment'
    );
  });

  it('clears branchName when prepareManualOrderDraft explicitly selects branchId null', async () => {
    const tools = buildMerchantAgentTools(
      makeStaffCtx({ orders: { create: true } }),
      {
        surface: 'mobile-admin',
        screen: 'orders',
        branchId: 'd1111111-1111-4111-8111-111111111111',
        branchName: 'Ikeja Branch A',
      },
      { onSideEffectStarted: vi.fn() }
    );

    const draftTool = tools.prepareManualOrderDraft;
    expect(draftTool?.execute).toBeDefined();
    const draft = (await draftTool?.execute?.(
      {
        customerName: 'Ada Obi',
        branchId: null,
        paymentStatus: 'unpaid',
        discountAmount: 0,
        shippingFee: 0,
        taxAmount: 0,
        items: [{ name: 'Cable', quantity: 1, price: 5000 }],
      },
      { toolCallId: 'tc-1', messages: [] }
    )) as { branchId?: string | null; branchName?: string | null };

    expect(draft.branchId).toBeNull();
    expect(draft.branchName).toBeNull();
  });
});
