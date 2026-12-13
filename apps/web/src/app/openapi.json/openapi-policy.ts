import {
  AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS,
  AGENTIC_DEPRECATION_POLICY_URL,
  buildAgenticDiscoveryHeaders,
} from '@/lib/agentic/agentic-response-headers';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';
import { normalizeBaseUrl } from '@/lib/agentic/normalize-base-url';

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
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  return {
    agenticBearerHmac: {
      type: 'http',
      scheme: 'bearer',
      description:
        'Bearer token plus HMAC request-signing headers described in /agent-commerce.json.',
    },
    agenticOAuth2: {
      type: 'oauth2',
      description:
        'Scoped agent-auth permission declarations matching /.well-known/oauth-protected-resource. Credentials are provisioned via manual approval at /.well-known/agent-auth and sent with agenticBearerHmac HMAC request signing as documented in /auth.md.',
      flows: {
        clientCredentials: {
          tokenUrl: `${normalizedBaseUrl}/.well-known/agent-auth/claim`,
          scopes: {
            'agent:catalog:read':
              'Search and inspect storefront catalog products and variants',
            'agent:checkout:write':
              'Create, update, and complete signed agentic checkout sessions and read resulting orders',
          },
        },
      },
    },
  };
}
