import { describe, expect, it } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import { buildMerchantAgentSystemPrompt } from './system-prompt';

const CTX: MerchantAgentAuthContext = {
  supabase: {} as MerchantAgentAuthContext['supabase'],
  userId: 'u-1',
  merchantId: 'm-1',
  merchantSlug: 'pilot',
  businessName: 'Pilot Store',
  access: {
    merchantId: 'm-1',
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

describe('buildMerchantAgentSystemPrompt', () => {
  it('embeds store identity, currency, operational rules, and branch-scoped screen context', () => {
    const prompt = buildMerchantAgentSystemPrompt(CTX, {
      surface: 'mobile-admin',
      screen: 'orders',
      branchId: '11111111-1111-4111-8111-111111111111',
      branchName: 'Ikeja Branch',
      entityId: '22222222-2222-4222-8222-222222222222',
      entityLabel: 'Order #ORD-12',
      activeFilters: { status: 'unpaid' },
    });

    expect(prompt).toContain('Pilot Store');
    expect(prompt).toContain('currency: NGN');
    expect(prompt).toContain('Ikeja Branch');
    expect(prompt).toContain('Order #ORD-12');
    expect(prompt).toContain('status=unpaid');
  });

  it('defaults to store-wide scope when no branch is active', () => {
    const prompt = buildMerchantAgentSystemPrompt(CTX, {
      surface: 'mobile-admin',
      screen: 'home',
    });
    expect(prompt).toContain('All locations (store-wide)');
  });
});
