import { afterEach, beforeEach, vi } from 'vitest';

vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimitDetailed: async () => ({ verdict: 'allowed' }),
}));
vi.mock('@/app/api/shipping/quotes/resolve-public-merchant-sender', () => ({
  resolvePublicMerchantSender: async () => ({
    ok: true,
    country: 'NG',
    sender: {
      address: '1 Merchant Road',
      phone: '08011112222',
      city: 'Ikeja',
      state: 'Lagos',
      countryCode: 'NG',
    },
  }),
}));
vi.mock('@/lib/shipping', async () => {
  const { randomUUID } = await import('node:crypto');
  return {
    shippingService: {
      getProviderQuotes: async () => [
        {
          id: randomUUID(),
          provider: 'GIGL',
          currency: 'NGN',
          providerRateId: 'fixture-gig-rate',
          price: 1500,
          providerCost: 1000,
          serviceTier: 'Standard',
          estimatedDays: 2,
          expiresAt: new Date(Date.now() + 600_000),
        },
      ],
    },
  };
});
export function usePartnerLifecycleTransport() {
  beforeEach(() => {
    const fixtureBase = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!fixtureBase || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fixtureBase)) {
      throw new Error('Partner lifecycle requires a local PostgREST address');
    }
    const fetchOriginal = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== fixtureBase || !url.pathname.startsWith('/rest/v1/')) {
        throw new Error(
          'Unexpected outbound request in partner lifecycle fixture'
        );
      }
      url.pathname = url.pathname.slice('/rest/v1'.length);
      return fetchOriginal(url, init);
    });
  });

  afterEach(() => vi.unstubAllGlobals());
}
