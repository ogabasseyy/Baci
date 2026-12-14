import { describe, expect, it } from 'vitest';
import { buildPlatformOpenApiDocument } from './platform-openapi';

describe('buildPlatformOpenApiDocument', () => {
  it('builds a platform OpenAPI 3.1 document matching real discovery and merchant routes', () => {
    const doc = buildPlatformOpenApiDocument('https://usebaci.com');

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Baci Platform API');
    expect(doc.info['x-deprecation-policy']).toMatchObject({
      minimum_notice_days: 90,
    });
    expect(doc.servers).toEqual([{ url: 'https://usebaci.com' }]);

    expect(Object.keys(doc.paths)).toEqual([
      '/.well-known/api-catalog',
      '/.well-known/oauth-authorization-server',
      '/.well-known/agent-skills/index.json',
      '/api/products',
      '/api/orders',
    ]);
    expect(doc.paths).not.toHaveProperty(
      '/.well-known/oauth-protected-resource'
    );
  });

  it('documents cookie authentication and exact query parameters for merchant routes', () => {
    const doc = buildPlatformOpenApiDocument('https://usebaci.com');
    const productsGet = doc.paths['/api/products'].get;
    const ordersGet = doc.paths['/api/orders'].get;

    expect(productsGet.security).toEqual([{ merchantSessionCookie: [] }]);
    expect(
      productsGet.parameters.map((param) =>
        'name' in param ? param.name : param.$ref
      )
    ).toEqual(['#/components/parameters/ApiVersion', 'limit', 'page']);
    expect(
      'schema' in productsGet.parameters[2]
        ? productsGet.parameters[2].schema
        : undefined
    ).toMatchObject({
      type: 'integer',
      minimum: 1,
      maximum: 10000,
    });

    expect(ordersGet.security).toEqual([{ merchantSessionCookie: [] }]);
    expect(
      ordersGet.parameters.map((param) =>
        'name' in param ? param.name : param.$ref
      )
    ).toEqual([
      '#/components/parameters/ApiVersion',
      'payment_status',
      'shipping_status',
      'search',
    ]);
    expect(doc.components.parameters.ApiVersion).toMatchObject({
      name: 'Api-Version',
      in: 'header',
      required: false,
    });
    expect(doc.components.schemas).toHaveProperty('ApiCatalogLinkset');
    expect(doc.components.schemas).toHaveProperty(
      'OAuthAuthorizationServerMetadata'
    );
    expect(doc.components.schemas).toHaveProperty('AgentSkillsIndex');
  });

  it('publishes OAuth 2.0 metadata and structured JSON error responses', () => {
    const doc = buildPlatformOpenApiDocument('https://usebaci.com');

    expect(doc.components.securitySchemes.merchantSessionCookie).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: expect.stringMatching(/^sb-[a-z0-9-]+-auth-token$/),
      description: expect.stringContaining('.0'),
    });
    expect(
      doc.components.securitySchemes.baciOAuth2.flows.authorizationCode
    ).toMatchObject({
      authorizationUrl: expect.stringMatching(/\/auth\/v1\/oauth\/authorize$/),
      tokenUrl: expect.stringMatching(/\/auth\/v1\/oauth\/token$/),
      scopes: {
        openid: expect.any(String),
        email: expect.any(String),
        profile: expect.any(String),
        offline_access: expect.any(String),
      },
    });
    expect(doc.components.schemas.ErrorResponse.required).toEqual(['error']);
  });
});
