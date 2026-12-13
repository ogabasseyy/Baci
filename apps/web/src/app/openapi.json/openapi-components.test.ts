import { describe, expect, it } from 'vitest';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/request-integrity';
import {
  buildErrorResponseDefinition,
  buildOpenApiComponents,
  buildOpenApiInfo,
  buildOpenApiUnavailableResponse,
  isServedByAgenticHandlers,
  OPENAPI_CONTRACT_VERSION,
  RESOURCE_ERROR_RESPONSES,
  STANDARD_ERROR_RESPONSES,
} from './openapi-components';

describe('openapi-components', () => {
  it('exposes the required Api-Version header and supported versions', () => {
    const components = buildOpenApiComponents(false);

    expect(OPENAPI_CONTRACT_VERSION).toBe(AGENTIC_API_VERSION);
    expect(components.parameters.ApiVersion).toMatchObject({
      name: 'Api-Version',
      in: 'header',
      required: true,
      schema: {
        enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
        default: AGENTIC_API_VERSION,
      },
    });
    expect(STANDARD_ERROR_RESPONSES['400']).toBeDefined();
    expect(RESOURCE_ERROR_RESPONSES['404']).toBeDefined();
    expect(buildErrorResponseDefinition('Bad input').description).toBe(
      'Bad input'
    );
  });

  it('enforces CatalogSearchRequest anyOf and required CheckoutSessionRequest item IDs', () => {
    const components = buildOpenApiComponents(true);

    expect(components.schemas.CatalogSearchRequest.anyOf).toHaveLength(2);
    expect(components.schemas.CatalogProductRequest.required).toEqual(['id']);
    expect(components.schemas.CheckoutSessionRequest.required).toEqual([
      'items',
    ]);
    expect(
      components.schemas.CheckoutSessionRequest.properties.items.items.required
    ).toEqual(['id', 'quantity']);
    expect(components.schemas.ErrorResponse.required).toEqual(['error']);
    expect(components.securitySchemes.agenticBearerHmac['x-scopes']).toEqual({
      'agent:catalog:read': expect.any(String),
      'agent:checkout:write': expect.any(String),
    });
    expect(components.securitySchemes.storefrontOAuth2).toMatchObject({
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
  });

  it('scopes OpenAPI handler eligibility, info block, and 404 headers', () => {
    expect(
      isServedByAgenticHandlers({
        configuredSlug: 'acme',
        isOgabasseyHost: false,
        merchantSlug: 'acme',
      })
    ).toBe(true);
    expect(
      isServedByAgenticHandlers({
        configuredSlug: 'acme',
        isOgabasseyHost: true,
        merchantSlug: 'ogabassey',
      })
    ).toBe(false);
    expect(
      isServedByAgenticHandlers({
        configuredSlug: undefined,
        isOgabasseyHost: true,
        merchantSlug: 'ogabassey',
      })
    ).toBe(true);

    expect(buildOpenApiInfo('Acme')).toMatchObject({
      title: 'Acme Agentic Commerce API',
      version: OPENAPI_CONTRACT_VERSION,
      'x-deprecation-policy': {
        minimum_notice_days: 90,
        headers: ['Deprecation', 'Sunset', 'Link'],
        policy_url: 'https://usebaci.com/developers#versioning-and-deprecation',
      },
    });
    const componentsWithHeaders = buildOpenApiComponents(false);
    expect(componentsWithHeaders.headers).toMatchObject({
      ApiVersion: expect.any(Object),
      Deprecation: expect.any(Object),
      Sunset: expect.any(Object),
      RateLimitLimit: expect.any(Object),
      RateLimitPolicy: expect.any(Object),
      RetryAfter: expect.any(Object),
    });
    expect(
      componentsWithHeaders.responses.TooManyRequests.headers
    ).toMatchObject({
      'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
      'RateLimit-Policy': { $ref: '#/components/headers/RateLimitPolicy' },
      'Retry-After': { $ref: '#/components/headers/RetryAfter' },
    });
    expect(
      buildOpenApiUnavailableResponse({ 'CDN-Cache-Control': 'no-store' })
    ).toEqual({
      body: {
        error: 'Agentic commerce API is not enabled for this storefront',
      },
      init: {
        status: 404,
        headers: {
          'CDN-Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, noarchive',
        },
      },
    });
  });
});
