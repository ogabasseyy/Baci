import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn(),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { runSubdomainRouting } from './subdomain-routing';

describe('subdomain routing insurance bridge', () => {
  beforeEach(() => {
    vi.mocked(getCustomDomainForSlug).mockReset();
  });

  it('keeps the insurance sdk-claim bridge on the trusted subdomain without redirecting or rewriting', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('shop.example');

    const response = await runSubdomainRouting(
      new NextRequest('https://shop.usebaci.com/insurance/sdk-claim?token=abc'),
      '/insurance/sdk-claim',
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );

    expect(response?.headers.get('x-middleware-next')).toBe('1');
    expect(response?.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response?.headers.get('location')).toBeNull();
    expect(response?.headers.get('x-middleware-request-x-merchant-slug')).toBe(
      'shop'
    );
    expect(response?.headers.get('Permissions-Policy')).toContain(
      'https://sdk.mycover.ai'
    );
    expect(getCustomDomainForSlug).not.toHaveBeenCalled();
  });
});
