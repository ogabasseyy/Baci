import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveStorefrontAgentMerchant = vi.fn();

vi.mock('@/lib/agentic/resolve-storefront-agent-merchant', () => ({
  resolveStorefrontAgentDisplayName: ({
    fallback,
    merchant,
  }: {
    fallback: string;
    merchant?: { business_name?: string | null } | null;
  }) => merchant?.business_name?.trim() || fallback,
  resolveStorefrontAgentMerchant,
}));

vi.mock('@/lib/agentic/storefront-agent-discovery-response', () => ({
  buildStorefrontAgentDiscoveryGateResponse: () => null,
}));

describe('GET /openapi.json security schemes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ogabassey.supabase.co');
    resolveStorefrontAgentMerchant.mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      merchant: {
        business_name: 'Ogabassey',
        slug: 'ogabassey',
      },
    });
  });

  it('publishes agenticBearerHmac x-scopes and storefrontOAuth2 metadata on the storefront route', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.components.securitySchemes.agenticBearerHmac).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      'x-scopes': {
        'agent:catalog:read': expect.any(String),
        'agent:checkout:write': expect.any(String),
      },
    });
    expect(body.components.parameters.IdempotencyKey).toMatchObject({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
    });
    expect(
      body.paths['/api/agentic/checkout-sessions'].post.parameters
    ).toContainEqual({ $ref: '#/components/parameters/IdempotencyKey' });
    expect(
      body.paths['/api/agentic/checkout-sessions/{id}'].put.parameters
    ).toContainEqual({ $ref: '#/components/parameters/IdempotencyKey' });
    expect(
      body.paths['/api/agentic/checkout-sessions/{id}/complete'].post.parameters
    ).toContainEqual({ $ref: '#/components/parameters/IdempotencyKey' });
    expect(body.components.securitySchemes.storefrontOAuth2).toMatchObject({
      type: 'oauth2',
      flows: {
        authorizationCode: {
          authorizationUrl:
            'https://ogabassey.supabase.co/auth/v1/oauth/authorize',
          tokenUrl: 'https://ogabassey.supabase.co/auth/v1/oauth/token',
          scopes: {
            openid: expect.any(String),
            email: expect.any(String),
            profile: expect.any(String),
            offline_access: expect.any(String),
          },
        },
      },
    });
  });
});
