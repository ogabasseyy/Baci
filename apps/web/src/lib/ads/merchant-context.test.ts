import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fallbackAccess = vi.fn();
const merchantContext = vi.fn();
const requireMerchantFeatureAccess = vi.fn();
vi.mock('@/lib/api-auth', () => ({
  getUserAccess: (...args: unknown[]) => fallbackAccess(...args),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) => merchantContext(...args),
  toUserAccess: (context: { merchantId: string }) => ({
    merchantId: context.merchantId,
    permissions: {},
  }),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: (...args: unknown[]) =>
    requireMerchantFeatureAccess(...args),
}));

import { resolveAdsMerchantAccess } from './merchant-context';

describe('resolveAdsMerchantAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireMerchantFeatureAccess.mockResolvedValue(null);
  });

  it('binds an authorized selected merchant header instead of an unordered fallback merchant', async () => {
    const supabase = {};
    fallbackAccess.mockResolvedValue({ merchantId: 'fallback-merchant' });
    merchantContext.mockResolvedValue({ merchantId: 'selected-merchant' });

    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/accounts',
        {
          headers: {
            'x-baci-merchant-id': '550e8400-e29b-41d4-a716-446655440000',
          },
        }
      ),
      supabase: supabase as never,
      userId: 'user',
    });

    expect(result.access?.merchantId).toBe('selected-merchant');
    expect(fallbackAccess).not.toHaveBeenCalled();
    expect(merchantContext).toHaveBeenCalledWith(supabase, 'user', {
      requestedMerchantId: '550e8400-e29b-41d4-a716-446655440000',
    });
  });

  it('rejects an invalid selected merchant before it falls back or queries access', async () => {
    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/accounts',
        {
          headers: { 'x-baci-merchant-id': 'not-a-merchant-id' },
        }
      ),
      supabase: {} as never,
      userId: 'user',
    });

    expect(result.response?.status).toBe(400);
    expect(fallbackAccess).not.toHaveBeenCalled();
    expect(merchantContext).not.toHaveBeenCalled();
  });

  it('uses the validated OAuth navigation merchant query when explicitly requested', async () => {
    merchantContext.mockResolvedValue({ merchantId: 'oauth-merchant' });

    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/connect?merchantId=550e8400-e29b-41d4-a716-446655440000'
      ),
      source: 'query',
      supabase: {} as never,
      userId: 'user',
    });

    expect(result.access?.merchantId).toBe('oauth-merchant');
  });

  it('rejects an invalid OAuth navigation merchant query before resolving access', async () => {
    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/connect?merchantId=invalid'
      ),
      source: 'query',
      supabase: {} as never,
      userId: 'user',
    });

    expect(result.response?.status).toBe(400);
    expect(fallbackAccess).not.toHaveBeenCalled();
    expect(merchantContext).not.toHaveBeenCalled();
  });

  it('validates the signed OAuth merchant before resolving callback access', async () => {
    merchantContext.mockResolvedValue({ merchantId: 'callback-merchant' });

    const result = await resolveAdsMerchantAccess({
      merchantId: '550e8400-e29b-41d4-a716-446655440000',
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/callback'
      ),
      supabase: {} as never,
      userId: 'user',
    });

    expect(result.access?.merchantId).toBe('callback-merchant');
  });

  it('returns 402 when a Free merchant lacks growth_integrations entitlement', async () => {
    merchantContext.mockResolvedValue({ merchantId: 'free-merchant' });
    requireMerchantFeatureAccess.mockResolvedValueOnce(
      NextResponse.json(
        {
          code: 'requires_upgrade',
          error: 'Growth integrations require Baci Pro',
        },
        { status: 402 }
      )
    );

    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/connect?merchantId=550e8400-e29b-41d4-a716-446655440000'
      ),
      source: 'query',
      supabase: {} as never,
      userId: 'user',
    });

    expect(requireMerchantFeatureAccess).toHaveBeenCalledWith(
      expect.anything(),
      'free-merchant',
      'growth_integrations'
    );
    expect(result.access).toBeNull();
    expect(result.response?.status).toBe(402);
  });

  it('skips growth_integrations gating when explicitly opted out for status or disconnect', async () => {
    merchantContext.mockResolvedValue({ merchantId: 'downgraded-merchant' });

    const result = await resolveAdsMerchantAccess({
      request: new NextRequest(
        'https://usebaci.com/api/integrations/ads/meta/disconnect',
        {
          headers: {
            'x-baci-merchant-id': '550e8400-e29b-41d4-a716-446655440000',
          },
        }
      ),
      requireGrowthIntegrations: false,
      supabase: {} as never,
      userId: 'user',
    });

    expect(requireMerchantFeatureAccess).not.toHaveBeenCalled();
    expect(result.access?.merchantId).toBe('downgraded-merchant');
  });
});
