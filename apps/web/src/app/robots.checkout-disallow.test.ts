import { beforeEach, describe, expect, it, vi } from 'vitest';

let mockHost = 'usebaci.com';

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(() =>
    Promise.resolve({
      get: vi.fn((name: string) => {
        if (name.toLowerCase() === 'host') return mockHost;
        return null;
      }),
    })
  ),
}));

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: vi.fn(async () => ({
    id: 'merchant-1',
    feature_settings: { blog_enabled: false },
  })),
}));

vi.mock('@/lib/storefront-route-identifier', () => ({
  resolveRouteIdentifier: vi.fn(() => 'ogabassey'),
}));

describe('robots /checkout disallow policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'usebaci.com';
  });

  it.each([
    ['platform domain', 'usebaci.com'],
    ['merchant subdomain', 'ogabassey.usebaci.com'],
    ['custom domain', 'ogabassey.com'],
  ])('disallows both /checkout and /checkout/ on %s', async (_label, host) => {
    const { default: robots } = await import('./robots');
    mockHost = host;

    const result = await robots();
    const defaultRule = Array.isArray(result.rules)
      ? result.rules[0]
      : result.rules;
    const disallows = defaultRule.disallow as string[];

    expect(disallows).toContain('/checkout');
    expect(disallows).toContain('/checkout/');
  });
});
