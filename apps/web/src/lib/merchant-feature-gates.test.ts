import { describe, expect, it, vi } from 'vitest';
import {
  FREE_PRODUCT_LIMIT,
  getMerchantFeatureAccess,
  isPlanUpgradeDbError,
  merchantFeatureUpgradeResponse,
  merchantHasFeature,
  requireMerchantFeatureAccess,
  requireProductCreationAccess,
} from './merchant-feature-gates';

describe('merchantHasFeature', () => {
  it('keeps the Next facade delegated to the pure predicate', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/lib/merchant-feature-gates.ts'),
      'utf8'
    );
    expect(source).toContain("from './merchant-has-feature'");
    expect(source).not.toContain('FEATURE_PLAN_TIERS');
    expect(source).not.toContain('normalizePremiumFeatures');
  });

  it('allows active paid plan tiers', () => {
    expect(
      merchantHasFeature(
        { plan_tier: 'business', premium_features: [] },
        'marketplace_sync'
      )
    ).toBe(true);
  });

  it('allows starter merchants to use custom domains only', () => {
    expect(
      merchantHasFeature(
        { plan_expires_at: null, plan_tier: 'starter', premium_features: [] },
        'custom_domain'
      )
    ).toBe(true);
    expect(
      merchantHasFeature(
        { plan_expires_at: null, plan_tier: 'starter', premium_features: [] },
        'marketplace_sync'
      )
    ).toBe(false);
  });

  it('allows explicit feature grants for free plans', () => {
    expect(
      merchantHasFeature(
        { plan_tier: 'free', premium_features: ['custom_domain'] },
        'custom_domain'
      )
    ).toBe(true);
    expect(
      merchantHasFeature(
        { plan_tier: 'free', premium_features: ['growth_integrations'] },
        'growth_integrations'
      )
    ).toBe(true);
  });

  it('blocks expired paid plans without an explicit grant', () => {
    expect(
      merchantHasFeature(
        {
          plan_expires_at: '2026-01-01T00:00:00.000Z',
          plan_tier: 'pro',
          premium_features: [],
        },
        'marketplace_sync',
        new Date('2026-06-28T00:00:00.000Z')
      )
    ).toBe(false);
  });
});

describe('getMerchantFeatureAccess', () => {
  it('checks merchant plan fields with a column-limited query', async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'pro',
        premium_features: [],
      },
      error: null,
    });
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    const supabase = {
      from: vi.fn(() => ({ select })),
    };

    const result = await getMerchantFeatureAccess(
      supabase as unknown as Parameters<typeof getMerchantFeatureAccess>[0],
      'merchant-1',
      'custom_domain'
    );

    expect(result).toMatchObject({ allowed: true, error: null });
    expect(supabase.from).toHaveBeenCalledWith('merchants');
    expect(select).toHaveBeenCalledWith(
      'id, plan_tier, plan_expires_at, premium_features'
    );
    expect(eq).toHaveBeenCalledWith('id', 'merchant-1');
  });
});

describe('merchantFeatureUpgradeResponse', () => {
  it('returns a payment-required upgrade response', async () => {
    const response = merchantFeatureUpgradeResponse('custom_domain');

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error: 'Custom domains require Baci Starter or higher',
    });
  });

  it('returns a growth integrations upgrade response', async () => {
    const response = merchantFeatureUpgradeResponse('growth_integrations');

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error: 'Growth integrations require Baci Pro',
    });
  });

  it('returns multi_branch and unlimited_products upgrade responses', async () => {
    const branchResponse = merchantFeatureUpgradeResponse('multi_branch');
    expect(branchResponse.status).toBe(402);
    await expect(branchResponse.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error: 'Multi-branch support requires Baci Pro',
    });

    const productResponse =
      merchantFeatureUpgradeResponse('unlimited_products');
    expect(productResponse.status).toBe(402);
    await expect(productResponse.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error:
        'Your current plan is limited to 10 products. Upgrade to Baci Pro for unlimited products.',
    });
  });
});

describe('requireMerchantFeatureAccess', () => {
  it('returns null when the merchant has access', async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'pro',
        premium_features: [],
      },
      error: null,
    });
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    const supabase = {
      from: vi.fn(() => ({ select })),
    };

    await expect(
      requireMerchantFeatureAccess(
        supabase as unknown as Parameters<
          typeof requireMerchantFeatureAccess
        >[0],
        'merchant-1',
        'marketplace_sync'
      )
    ).resolves.toBeNull();
  });

  it('returns 500 when entitlement lookup fails', async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'database unavailable' },
    });
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    const supabase = {
      from: vi.fn(() => ({ select })),
    };

    const response = await requireMerchantFeatureAccess(
      supabase as unknown as Parameters<typeof requireMerchantFeatureAccess>[0],
      'merchant-1',
      'marketplace_sync'
    );

    expect(response?.status).toBe(500);
    await expect(response?.json()).resolves.toEqual({
      error: 'Failed to verify merchant plan',
    });
  });
});

describe('requireProductCreationAccess', () => {
  function createSupabaseMock({
    merchant,
    merchantError = null,
    productCount = 0,
    productCountError = null,
  }: {
    merchant: Record<string, unknown> | null;
    merchantError?: { message: string } | null;
    productCount?: number | null;
    productCountError?: { message: string } | null;
  }) {
    const merchantSingle = vi.fn().mockResolvedValue({
      data: merchant,
      error: merchantError,
    });
    const merchantEq = vi.fn(() => ({ single: merchantSingle }));
    const merchantSelect = vi.fn(() => ({ eq: merchantEq }));

    const productNeq = vi.fn().mockResolvedValue({
      count: productCount,
      data: null,
      error: productCountError,
    });
    const productEq = vi.fn(() => ({ neq: productNeq }));
    const productSelect = vi.fn(() => ({ eq: productEq }));

    const from = vi.fn((table: string) => {
      if (table === 'merchants') return { select: merchantSelect };
      if (table === 'products') return { select: productSelect };
      throw new Error(`Unexpected table ${table}`);
    });

    return { from, productSelect, productNeq };
  }

  it('allows Pro merchants without counting products', async () => {
    const mock = createSupabaseMock({
      merchant: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'pro',
        premium_features: [],
      },
    });

    await expect(
      requireProductCreationAccess(
        mock as unknown as Parameters<typeof requireProductCreationAccess>[0],
        'merchant-1'
      )
    ).resolves.toBeNull();
    expect(mock.productSelect).not.toHaveBeenCalled();
  });

  it('allows Free merchants below the 10-product limit', async () => {
    const mock = createSupabaseMock({
      merchant: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'free',
        premium_features: [],
      },
      productCount: FREE_PRODUCT_LIMIT - 1,
    });

    await expect(
      requireProductCreationAccess(
        mock as unknown as Parameters<typeof requireProductCreationAccess>[0],
        'merchant-1'
      )
    ).resolves.toBeNull();
    expect(mock.productNeq).toHaveBeenCalledWith('status', 'archived');
  });

  it('blocks Free merchants at or above the 10-product limit with 402', async () => {
    const mock = createSupabaseMock({
      merchant: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'free',
        premium_features: [],
      },
      productCount: FREE_PRODUCT_LIMIT,
    });

    const response = await requireProductCreationAccess(
      mock as unknown as Parameters<typeof requireProductCreationAccess>[0],
      'merchant-1'
    );

    expect(response?.status).toBe(402);
    await expect(response?.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error:
        'Your current plan is limited to 10 products. Upgrade to Baci Pro for unlimited products.',
    });
  });

  it('blocks bulk imports that would exceed the 10-product limit', async () => {
    const mock = createSupabaseMock({
      merchant: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'starter',
        premium_features: [],
      },
      productCount: 8,
    });

    const response = await requireProductCreationAccess(
      mock as unknown as Parameters<typeof requireProductCreationAccess>[0],
      'merchant-1',
      3
    );

    expect(response?.status).toBe(402);
  });

  it('returns 500 when product count query fails', async () => {
    const mock = createSupabaseMock({
      merchant: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'free',
        premium_features: [],
      },
      productCountError: { message: 'count failed' },
    });

    const response = await requireProductCreationAccess(
      mock as unknown as Parameters<typeof requireProductCreationAccess>[0],
      'merchant-1'
    );

    expect(response?.status).toBe(500);
    await expect(response?.json()).resolves.toEqual({
      error: 'Failed to verify product limit',
    });
  });
});

describe('isPlanUpgradeDbError', () => {
  it('matches both PostgREST-parsed requires_upgrade and raw PGRST JSON payloads', () => {
    expect(isPlanUpgradeDbError({ code: 'requires_upgrade' })).toBe(true);
    expect(
      isPlanUpgradeDbError({
        code: 'PGRST',
        details: JSON.stringify({ status: 402 }),
        message: JSON.stringify({
          code: 'requires_upgrade',
          message: 'Product limit reached',
        }),
      })
    ).toBe(true);
    expect(
      isPlanUpgradeDbError({ code: '23505', message: 'duplicate key' })
    ).toBe(false);
    expect(isPlanUpgradeDbError(null)).toBe(false);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
