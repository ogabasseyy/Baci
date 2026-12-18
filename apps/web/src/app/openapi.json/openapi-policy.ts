import {
  AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS,
  AGENTIC_DEPRECATION_POLICY_URL,
  buildAgenticDiscoveryHeaders,
} from '@/lib/agentic/agentic-response-headers';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';
import { buildOAuthAuthorizationServerMetadata } from '@/lib/agentic/oauth-authorization-server-metadata';

export const OPENAPI_EXTERNAL_DOCS = {
  description:
    'Baci Developer Portal — API Versioning, Deprecation, and Rate Limit Policy',
  url: AGENTIC_DEPRECATION_POLICY_URL,
} as const;

export const OPENAPI_DEPRECATION_POLICY = {
  minimum_notice_days: AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS,
  headers: ['Deprecation', 'Sunset', 'Link'],
  policy_url: AGENTIC_DEPRECATION_POLICY_URL,
} as const;

export const OPENAPI_COMPONENT_HEADERS = {
  ApiVersion: {
    description: 'Negotiated date-based API contract version (YYYY-MM-DD).',
    schema: {
      type: 'string',
      enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
    },
  },
  Deprecation: {
    description:
      'RFC 8594 deprecation timestamp returned when a caller requests a deprecated Api-Version.',
    schema: { type: 'string' },
  },
  Sunset: {
    description:
      'RFC 8594 HTTP-date indicating when a deprecated Api-Version will be retired (at least 90 days after Deprecation).',
    schema: { type: 'string' },
  },
  RateLimitLimit: {
    description:
      'Maximum requests permitted in the current rate-limit window (enforced by proxy on /api/* routes; advisory policy value on static discovery documents).',
    schema: { type: 'integer' },
  },
  RateLimitPolicy: {
    description:
      'IETF rate-limit quota policy in "<limit>;w=<window-seconds>" format (enforced on /api/* routes; advisory policy value on static discovery documents).',
    schema: { type: 'string' },
  },
  RetryAfter: {
    description:
      'Seconds to wait before retrying after a 429 Too Many Requests response.',
    schema: { type: 'integer' },
  },
} as const;

export const OPENAPI_IDEMPOTENCY_KEY_PARAMETER = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Caller-generated unique key used to safely replay checkout mutations without creating duplicate orders or sessions.',
  schema: {
    type: 'string',
    minLength: 1,
    pattern: '\\S',
  },
} as const;

export const IDEMPOTENCY_KEY_PARAMETER_REF = {
  $ref: '#/components/parameters/IdempotencyKey',
} as const;

export const OPENAPI_RATE_LIMIT_RESPONSE_HEADERS = {
  'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
  'RateLimit-Policy': { $ref: '#/components/headers/RateLimitPolicy' },
  'Retry-After': { $ref: '#/components/headers/RetryAfter' },
} as const;

export function buildOpenApiResponseHeaders(): Record<string, string> {
  return buildAgenticDiscoveryHeaders('/openapi.json', {
    'Api-Version': AGENTIC_API_VERSION,
  });
}

export function buildStorefrontOpenApiSecuritySchemes(baseUrl: string) {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    'https://placeholder.supabase.co';
  const oauthMetadata = buildOAuthAuthorizationServerMetadata({
    baseUrl,
    supabaseUrl,
  });

  return {
    agenticBearerHmac: {
      type: 'http',
      scheme: 'bearer',
      description:
        'Bearer token plus HMAC request-signing headers described in /agent-commerce.json. Agent-auth credentials are provisioned via manual approval at /.well-known/agent-auth with scopes declared in /.well-known/oauth-protected-resource.',
      'x-scopes': {
        'agent:catalog:read':
          'Search and inspect storefront catalog products and variants',
        'agent:checkout:write':
          'Create, update, and complete signed agentic checkout sessions and read resulting orders',
      },
    },
    storefrontOAuth2: {
      type: 'oauth2',
      description:
        'OAuth 2.0 authorization server advertised by /.well-known/oauth-authorization-server with PKCE S256 support.',
      flows: {
        authorizationCode: {
          authorizationUrl: oauthMetadata.authorization_endpoint,
          tokenUrl: oauthMetadata.token_endpoint,
          scopes: {
            openid: 'OpenID Connect authentication scope',
            email: 'Read the authenticated account email address',
            profile: 'Read the authenticated account profile',
            offline_access: 'Request refresh tokens for long-lived access',
          },
        },
      },
    },
  };
}
