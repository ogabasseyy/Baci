// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_AGENTIC_API_VERSIONS } from '@/lib/agentic/request-integrity';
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
  custom_domain: 'merchant.example.com',
  is_published: true,
} as CachedMerchant;

describe('GET /openapi.json', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        if (identifier === 'acme' || identifier === 'merchant.example.com') {
          return thirdPartyMerchant;
        }
        return null;
      }
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('publishes an OpenAPI description matching implemented agentic routes and schemas', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('ratelimit-limit')).toBe('50');
    expect(response.headers.get('ratelimit-policy')).toBe('50;w=60');
    expect(response.headers.get('api-version')).toBe('2026-04-30');
    expect(body.openapi).toBe('3.1.0');
    expect(body.info.title).toBe('Ogabassey Agentic Commerce API');
    expect(body.info['x-deprecation-policy']).toMatchObject({
      minimum_notice_days: 90,
      headers: ['Deprecation', 'Sunset', 'Link'],
      policy_url: 'https://usebaci.com/developers#versioning-and-deprecation',
    });
    expect(body.externalDocs).toMatchObject({
      url: 'https://usebaci.com/developers#versioning-and-deprecation',
    });
    expect(body.components.headers).toMatchObject({
      ApiVersion: expect.any(Object),
      Deprecation: expect.any(Object),
      Sunset: expect.any(Object),
      RateLimitLimit: expect.any(Object),
      RateLimitPolicy: expect.any(Object),
      RetryAfter: expect.any(Object),
    });
    expect(
      body.components.responses.TooManyRequests.headers
    ).not.toHaveProperty('Api-Version');
    expect(body.servers).toEqual([{ url: 'https://ogabassey.com' }]);
    expect(body.paths).toMatchObject({
      '/api/agentic/catalog/search': expect.any(Object),
      '/api/agentic/catalog/lookup': expect.any(Object),
      '/api/agentic/catalog/product': expect.any(Object),
      '/api/agentic/checkout-sessions': expect.any(Object),
      '/api/agentic/checkout-sessions/{id}': {
        get: expect.any(Object),
        put: expect.objectContaining({ operationId: 'updateCheckoutSession' }),
      },
      '/api/agentic/checkout-sessions/{id}/complete': expect.any(Object),
      '/api/agentic/orders/{id}': expect.any(Object),
    });
    expect(
      body.paths['/api/agentic/checkout-sessions/{id}']
    ).not.toHaveProperty('patch');
    expect(body.paths).not.toHaveProperty('/api/shipping/quote');
    expect(body.paths).not.toHaveProperty('/api/shipping/quotes');
    expect(body.paths['/api/agentic/catalog/search'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(body.paths['/api/agentic/catalog/lookup'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(body.paths['/api/agentic/catalog/product'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(
      body.paths['/api/agentic/checkout-sessions/{id}/complete'].post
    ).toMatchObject({
      operationId: 'completeCheckoutSession',
      'x-payment-info': {
        intent: 'charge',
        method: 'card',
        amount: null,
        currency: 'NGN',
      },
      responses: {
        '200': expect.any(Object),
        '400': { $ref: '#/components/responses/BadRequest' },
        '401': { $ref: '#/components/responses/Unauthorized' },
        '402': expect.objectContaining({ description: 'Payment Required' }),
        '403': { $ref: '#/components/responses/Forbidden' },
        '404': { $ref: '#/components/responses/NotFound' },
        '409': { $ref: '#/components/responses/Conflict' },
        '428': { $ref: '#/components/responses/PreconditionRequired' },
        '429': { $ref: '#/components/responses/TooManyRequests' },
      },
    });
    expect(body.components.securitySchemes.agenticBearerHmac).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      'x-scopes': {
        'agent:catalog:read': expect.any(String),
        'agent:checkout:write': expect.any(String),
      },
    });
    expect(body.components.securitySchemes.storefrontOAuth2).toMatchObject({
      type: 'oauth2',
      flows: {
        authorizationCode: {
          authorizationUrl: expect.stringMatching(
            /\/auth\/v1\/oauth\/authorize$/
          ),
          tokenUrl: expect.stringMatching(/\/auth\/v1\/oauth\/token$/),
          scopes: {
            openid: expect.any(String),
            email: expect.any(String),
            profile: expect.any(String),
            offline_access: expect.any(String),
          },
        },
      },
    });
    expect(body.components.schemas.ErrorResponse).toMatchObject({
      type: 'object',
      required: ['error'],
      additionalProperties: true,
      properties: {
        error: { type: 'string' },
        code: { type: 'string' },
        message: { type: 'string' },
        details: expect.any(Object),
        request_id: { type: 'string' },
      },
    });
    expect(body.components.schemas.CatalogSearchRequest).toMatchObject({
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, pattern: '\\S' },
        filters: { type: 'object', additionalProperties: true },
      },
      anyOf: [
        {
          required: ['query'],
          properties: {
            query: { type: 'string', minLength: 1, pattern: '\\S' },
          },
        },
        {
          required: ['filters'],
          properties: {
            filters: {
              type: 'object',
              minProperties: 1,
              additionalProperties: true,
            },
          },
        },
      ],
    });
    expect(body.components.schemas.CatalogProductRequest).toMatchObject({
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
    });
    expect(
      body.components.schemas.CheckoutSessionRequest.properties.items.items
    ).toMatchObject({
      type: 'object',
      required: ['id', 'quantity'],
      properties: {
        id: { type: 'string' },
        quantity: { type: 'integer', minimum: 1, maximum: 20 },
      },
    });
    expect(body.components.parameters.ApiVersion).toMatchObject({
      name: 'Api-Version',
      in: 'header',
      required: true,
      schema: {
        type: 'string',
        enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
      },
    });
    for (const pathItem of Object.values(body.paths) as Record<
      string,
      { parameters?: { $ref?: string }[] }
    >[]) {
      for (const operation of Object.values(pathItem)) {
        expect(operation.parameters).toContainEqual({
          $ref: '#/components/parameters/ApiVersion',
        });
      }
    }
    expect(
      body.components.schemas.CheckoutCompleteRequest.properties.payment_data
        .properties.provider.enum
    ).toEqual(['paystack', 'paystack_bank_transfer']);
    expect(body.components.securitySchemes.agenticBearerHmac).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('withholds OpenAPI with 404 on hosts not served by /api/agentic/* handlers', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://merchant.example.com/openapi.json', {
        headers: { host: 'merchant.example.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body).toEqual({
      error: 'Agentic commerce API is not enabled for this storefront',
    });
  });

  it('cannot be bypassed on an opted-out storefront host by spoofing x-merchant-slug or x-forwarded-host', async () => {
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'victim.example') {
          return {
            ...thirdPartyMerchant,
            slug: 'victim',
            custom_domain: 'victim.example',
            storefront_brand_settings: { allow_agent_discovery: false },
          } as CachedMerchant;
        }
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        return null;
      }
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://victim.example/openapi.json', {
        headers: {
          host: 'victim.example',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
          'x-forwarded-host': 'ogabassey.com',
        },
      })
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      'victim.example'
    );
    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalledWith(
      'ogabassey'
    );
  });

  it('fails closed with retryable 503 when storefront merchant resolution fails', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('transient db timeout')
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('omits DVA providers and payment metadata while the agentic DVA mode is paused', async () => {
    vi.stubEnv('AGENTIC_PAYSTACK_DVA_MODE', 'paused');

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();
    const completeOperation =
      body.paths['/api/agentic/checkout-sessions/{id}/complete'].post;
    const paymentData =
      body.components.schemas.CheckoutCompleteRequest.properties.payment_data;

    expect(response.status).toBe(200);
    expect(completeOperation).not.toHaveProperty('x-payment-info');
    expect(completeOperation.responses['200'].description).not.toContain(
      'Paystack'
    );
    expect(paymentData.properties.provider.enum).toEqual(['pay_on_delivery']);
    expect(paymentData.required).toEqual(['provider']);
  });

  it('advertises https server URLs on production hosts even when the internal request URL uses http', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('http://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.servers).toEqual([{ url: 'https://ogabassey.com' }]);
  });

  it('serves a platform-safe OpenAPI 3.1 spec with OAuth scopes on usebaci.com', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://usebaci.com/openapi.json', {
        headers: { host: 'usebaci.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('ratelimit-limit')).toBe('50');
    expect(body.openapi).toBe('3.1.0');
    expect(body.info.title).toBe('Baci Platform API');
    expect(body.servers).toEqual([{ url: 'https://usebaci.com' }]);
    expect(body.paths).toMatchObject({
      '/.well-known/api-catalog': { get: { operationId: 'getApiCatalog' } },
      '/.well-known/oauth-authorization-server': {
        get: { operationId: 'getOAuthAuthorizationServerMetadata' },
      },
      '/.well-known/agent-skills/index.json': {
        get: { operationId: 'getAgentSkillsIndex' },
      },
      '/api/products': { get: { operationId: 'listMerchantProducts' } },
      '/api/orders': { get: { operationId: 'listMerchantOrders' } },
    });
    expect(body.paths).not.toHaveProperty(
      '/.well-known/oauth-protected-resource'
    );
    expect(body.paths['/api/products'].get.security).toEqual([
      { merchantSessionCookie: [] },
    ]);
    expect(body.paths['/api/orders'].get.security).toEqual([
      { merchantSessionCookie: [] },
    ]);
    expect(
      body.components.securitySchemes.baciOAuth2.flows.authorizationCode
    ).toMatchObject({
      authorizationUrl: expect.stringMatching(/\/auth\/v1\/oauth\/authorize$/),
      tokenUrl: expect.stringMatching(/\/auth\/v1\/oauth\/token$/),
      scopes: expect.objectContaining({
        openid: expect.any(String),
        email: expect.any(String),
      }),
    });
    expect(body.components.schemas.ErrorResponse.required).toEqual(['error']);
  });
});
