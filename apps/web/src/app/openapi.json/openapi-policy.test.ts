import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildOpenApiResponseHeaders,
  buildStorefrontOpenApiSecuritySchemes,
  OPENAPI_DEPRECATION_POLICY,
  OPENAPI_IDEMPOTENCY_KEY_PARAMETER,
} from './openapi-policy';

describe('openapi-policy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds OpenAPI response headers, deprecation policy, and Idempotency-Key schema', () => {
    const headers = buildOpenApiResponseHeaders();

    expect(headers['Api-Version']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(OPENAPI_DEPRECATION_POLICY.minimum_notice_days).toBe(90);
    expect(OPENAPI_IDEMPOTENCY_KEY_PARAMETER).toMatchObject({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: {
        type: 'string',
        minLength: 1,
        pattern: '\\S',
      },
    });
    expect(OPENAPI_IDEMPOTENCY_KEY_PARAMETER.schema).not.toHaveProperty(
      'maxLength'
    );
  });

  it('uses configured NEXT_PUBLIC_SUPABASE_URL for exact OAuth 2.0 endpoint origins', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj123.supabase.co');

    const schemes = buildStorefrontOpenApiSecuritySchemes(
      'https://ogabassey.com'
    );

    expect(schemes.agenticBearerHmac['x-scopes']).toEqual({
      'agent:catalog:read': expect.any(String),
      'agent:checkout:write': expect.any(String),
    });
    expect(schemes.storefrontOAuth2.flows.authorizationCode).toMatchObject({
      authorizationUrl: 'https://proj123.supabase.co/auth/v1/oauth/authorize',
      tokenUrl: 'https://proj123.supabase.co/auth/v1/oauth/token',
      scopes: {
        openid: expect.any(String),
        email: expect.any(String),
        profile: expect.any(String),
        offline_access: expect.any(String),
      },
    });
  });

  it('trims whitespace-padded NEXT_PUBLIC_SUPABASE_URL values', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '  https://trimmed.supabase.co/  ');

    const schemes = buildStorefrontOpenApiSecuritySchemes(
      'https://ogabassey.com/'
    );

    expect(schemes.storefrontOAuth2.flows.authorizationCode).toMatchObject({
      authorizationUrl: 'https://trimmed.supabase.co/auth/v1/oauth/authorize',
      tokenUrl: 'https://trimmed.supabase.co/auth/v1/oauth/token',
    });
  });

  it('falls back to the placeholder Supabase origin when NEXT_PUBLIC_SUPABASE_URL is absent or blank', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '   ');

    const schemes = buildStorefrontOpenApiSecuritySchemes(
      'https://ogabassey.com'
    );

    expect(schemes.storefrontOAuth2.flows.authorizationCode).toMatchObject({
      authorizationUrl:
        'https://placeholder.supabase.co/auth/v1/oauth/authorize',
      tokenUrl: 'https://placeholder.supabase.co/auth/v1/oauth/token',
    });
  });
});
