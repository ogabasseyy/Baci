import { describe, expect, it, vi } from 'vitest';
import {
  getMerchantFeatureAccess,
  getMerchantServerCartAccess,
  merchantFeatureUpgradeResponse,
  merchantHasFeature,
  requireMerchantFeatureAccess,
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

  it('grants server-cart access to edge_anonymous_cart merchants', async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: 'merchant-1',
        plan_expires_at: null,
        plan_tier: 'free',
        premium_features: ['edge_anonymous_cart'],
      },
      error: null,
    });
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({ eq: vi.fn(() => ({ single })) })),
      })),
    };

    const result = await getMerchantServerCartAccess(
      supabase as unknown as Parameters<typeof getMerchantServerCartAccess>[0],
      'merchant-1'
    );
    expect(result).toEqual({ allowed: true, error: null });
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

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
