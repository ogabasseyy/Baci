// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

const thirdPartyMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme Store',
  slug: 'acme',
  custom_domain: 'merchant.example',
  is_published: true,
} as CachedMerchant;

describe('GET /.well-known/oauth-protected-resource', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        if (identifier === 'acme' || identifier === 'merchant.example') {
          return thirdPartyMerchant;
        }
        return null;
      }
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('publishes protected resource metadata for a storefront served by the configured agentic handler', async () => {
    vi.stubEnv('BACI_AGENTIC_MERCHANT_SLUG', 'acme');
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://ogabassey.com/.well-known/oauth-protected-resource',
        { headers: { host: 'merchant.example' } }
      )
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body).toEqual({
      resource: 'https://merchant.example/api',
      resource_name: 'Acme Store Agentic Commerce API',
      resource_documentation: 'https://merchant.example/auth.md',
      authorization_servers: ['https://merchant.example/agent-auth/v1'],
      scopes_supported: ['agent:catalog:read', 'agent:checkout:write'],
      bearer_methods_supported: ['header'],
      agent_auth: {
        skill: 'https://merchant.example/auth.md',
        identity_endpoint: 'https://merchant.example/.well-known/agent-auth',
        claim_endpoint: 'https://merchant.example/.well-known/agent-auth/claim',
        register_uri: 'https://merchant.example/.well-known/agent-auth',
        claim_uri: 'https://merchant.example/.well-known/agent-auth/claim',
        revocation_uri:
          'https://merchant.example/.well-known/agent-auth/revoke',
        identity_types_supported: ['identity_assertion'],
        identity_assertion: {
          assertion_types_supported: [
            'urn:ietf:params:oauth:token-type:id-jag',
          ],
          credential_types_supported: ['api_key'],
          credential_format: 'bearer_hmac',
          registration_policy: 'manual_approval',
        },
        events_supported: [
          'https://schemas.workos.com/events/agent/auth/identity/assertion/revoked',
        ],
        service_documentation: 'https://merchant.example/auth.md',
      },
    });
  });

  it('uses the request URL host when Host header is absent', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/oauth-protected-resource')
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body.resource).toBe('https://ogabassey.com/api');
    expect(body.resource_name).toBe('Ogabassey Agentic Commerce API');
    expect(body.resource_documentation).toBe('https://ogabassey.com/auth.md');
    expect(body.authorization_servers).toEqual([
      'https://ogabassey.com/agent-auth/v1',
    ]);
    expect(body.agent_auth.register_uri).toBe(
      'https://ogabassey.com/.well-known/agent-auth'
    );
  });

  it('returns 404 when allow_agent_discovery is false or merchant lookup fails', async () => {
    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce({
      ...thirdPartyMerchant,
      storefront_brand_settings: { allow_agent_discovery: false },
    });

    const { GET } = await import('./route');
    const optedOutResponse = await GET(
      new Request(
        'https://merchant.example/.well-known/oauth-protected-resource',
        { headers: { host: 'merchant.example' } }
      )
    );
    expect(optedOutResponse.status).toBe(404);
    expect(optedOutResponse.headers.get('content-type')).toContain(
      'application/json'
    );
    expect(optedOutResponse.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(optedOutResponse.headers.get('cdn-cache-control')).toBe('no-store');
    expect(optedOutResponse.headers.get('vercel-cdn-cache-control')).toBe(
      'no-store'
    );
    expect(await optedOutResponse.json()).toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });

    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db timeout')
    );
    const failedResponse = await GET(
      new Request(
        'https://merchant.example/.well-known/oauth-protected-resource',
        { headers: { host: 'merchant.example' } }
      )
    );
    expect(failedResponse.status).toBe(503);
    expect(failedResponse.headers.get('content-type')).toContain(
      'application/json'
    );
    expect(failedResponse.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(failedResponse.headers.get('cdn-cache-control')).toBe('no-store');
    expect(failedResponse.headers.get('vercel-cdn-cache-control')).toBe(
      'no-store'
    );
    expect(failedResponse.headers.get('retry-after')).toBe('60');
  });

  it('withholds OAuth metadata with 404 on platform root and non-agentic hosts', async () => {
    const { GET } = await import('./route');

    const platformResponse = await GET(
      new Request('https://usebaci.com/.well-known/oauth-protected-resource', {
        headers: { host: 'usebaci.com' },
      })
    );
    expect(platformResponse.status).toBe(404);
    expect(platformResponse.headers.get('content-type')).toContain(
      'application/json'
    );
    expect(platformResponse.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(platformResponse.headers.get('cdn-cache-control')).toBe('no-store');
    expect(platformResponse.headers.get('vercel-cdn-cache-control')).toBe(
      'no-store'
    );
    expect(platformResponse.headers.get('x-robots-tag')).toBe(
      'noindex, noarchive'
    );

    const thirdPartyResponse = await GET(
      new Request(
        'https://merchant.example/.well-known/oauth-protected-resource',
        { headers: { host: 'merchant.example' } }
      )
    );
    expect(thirdPartyResponse.status).toBe(404);
    expect(thirdPartyResponse.headers.get('cdn-cache-control')).toBe(
      'no-store'
    );
    expect(await thirdPartyResponse.json()).toEqual({
      error: 'OAuth protected resource metadata is not enabled for this host',
    });
  });
});
