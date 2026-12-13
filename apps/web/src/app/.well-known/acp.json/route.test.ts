// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMerchantByIdentifier = vi.fn();

vi.mock('server-only', () => ({}));

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: (...args: unknown[]) =>
    mockGetMerchantByIdentifier(...args),
}));

function stubBaseEnv() {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.com');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('OPENAI_AGENTIC_MERCHANT_SLUG', 'ogabassey');
  vi.stubEnv('OPENAI_AGENTIC_API_KEY', 'agent-api-key');
  vi.stubEnv('OPENAI_AGENTIC_CONFIRMATION_KEY', 'confirmation-key');
  vi.stubEnv('OPENAI_AGENTIC_SIGNING_KEY', 'signing-key');
  vi.stubEnv('SUPABASE_JWT_SECRET', 'supabase-jwt-secret');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'paystack-secret');
}

function stubMerchant(overrides: Record<string, unknown> = {}) {
  mockGetMerchantByIdentifier.mockResolvedValue({
    business_name: 'Ogabassey',
    custom_domain: 'ogabassey.com',
    id: 'merchant-1',
    is_published: true,
    paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
    slug: 'ogabassey',
    ...overrides,
  });
}

describe('GET /.well-known/acp.json', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    stubBaseEnv();
    stubMerchant();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('publishes the ACP discovery document for storefront hosts', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/acp.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body).toMatchObject({
      protocol: {
        name: 'acp',
        version: '2026-04-30',
        supported_versions: ['2026-01-01', '2026-04-17', '2026-04-30'],
      },
      api_base_url: 'https://ogabassey.com/api/agentic',
      transports: ['rest'],
      capabilities: {
        services: ['checkout', 'orders'],
        supported_currencies: ['NGN'],
        supported_locales: ['en-NG'],
      },
    });
    expect(mockGetMerchantByIdentifier).toHaveBeenCalledWith('ogabassey.com');
  });

  it('returns 404 on the platform host', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://usebaci.com/.well-known/acp.json', {
        headers: { host: 'usebaci.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(body.error).toBe(
      'ACP discovery is only available on storefront hosts'
    );
    expect(mockGetMerchantByIdentifier).not.toHaveBeenCalled();
  });

  it('returns 404 when merchant is not enabled for ACP', async () => {
    vi.stubEnv('OPENAI_AGENTIC_MERCHANT_SLUG', '');

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/acp.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(body.error).toBe('ACP discovery is not enabled for this storefront');
  });

  it('removes checkout service when paused DVA is the only payment method', async () => {
    vi.stubEnv('AGENTIC_PAYSTACK_DVA_MODE', 'paused');

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/acp.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities.services).toEqual(['orders']);
    expect(body.capabilities.supported_currencies).toEqual([]);
    expect(body.capabilities.supported_locales).toEqual([]);
  });

  it('returns retryable 503 when merchant lookup fails', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const lookupError = new Error('db fail');
    mockGetMerchantByIdentifier.mockRejectedValue(lookupError);

    try {
      const { GET } = await import('./route');
      const response = await GET(
        new Request('https://ogabassey.com/.well-known/acp.json', {
          headers: { host: 'ogabassey.com' },
        })
      );
      const body = await response.json();

      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(response.headers.get('cdn-cache-control')).toBe('no-store');
      expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
      expect(response.headers.get('retry-after')).toBe('60');
      expect(response.headers.get('vary')).toBe('Accept');
      expect(response.headers.get('x-robots-tag')).toBe('noarchive');
      expect(body.error).toBe(
        'Storefront discovery is temporarily unavailable.'
      );
      expect(errorSpy).toHaveBeenCalledWith(
        'ACP_DISCOVERY_ERROR:',
        lookupError
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('returns 404 when the storefront disables allow_agent_discovery', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      is_published: true,
      storefront_brand_settings: { allow_agent_discovery: false },
    });

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/acp.json', {
        headers: { host: 'ogabassey.com' },
      })
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('ratelimit-limit')).toBe('50');
    expect(response.headers.get('ratelimit-policy')).toBe('50;w=60');
    expect(await response.json()).toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });
  });

  it('returns no-store 404 on *.vercel.app preview hosts without merchant lookup', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://preview-branch.vercel.app/.well-known/acp.json', {
        headers: { host: 'preview-branch.vercel.app' },
      })
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('ratelimit-limit')).toBe('50');
    expect(response.headers.get('ratelimit-policy')).toBe('50;w=60');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(mockGetMerchantByIdentifier).not.toHaveBeenCalled();
  });
});
