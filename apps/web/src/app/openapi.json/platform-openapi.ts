import {
  OPENAPI_COMPONENT_HEADERS,
  OPENAPI_DEPRECATION_POLICY,
  OPENAPI_EXTERNAL_DOCS,
  OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
} from '@/app/openapi.json/openapi-policy';
import { AGENTIC_API_VERSION } from '@/lib/agentic/api-versions';
import { buildOAuthAuthorizationServerMetadata } from '@/lib/agentic/oauth-authorization-server-metadata';

const JSON_ERROR_RESPONSE = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  },
} as const;

const PRODUCT_LIST_PARAMETERS = [
  {
    name: 'limit',
    in: 'query',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100 },
    description: 'Maximum number of products to return per page.',
  },
  {
    name: 'page',
    in: 'query',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 10000 },
    description: '1-based page number.',
  },
] as const;

const ORDER_LIST_PARAMETERS = [
  {
    name: 'payment_status',
    in: 'query',
    required: false,
    schema: { type: 'string' },
    description: 'Optional payment status filter.',
  },
  {
    name: 'shipping_status',
    in: 'query',
    required: false,
    schema: { type: 'string' },
    description: 'Optional shipping status filter.',
  },
  {
    name: 'search',
    in: 'query',
    required: false,
    schema: { type: 'string' },
    description: 'Optional search filter for order number or customer details.',
  },
] as const;

const AUTHENTICATED_ERROR_RESPONSES = {
  '400': { $ref: '#/components/responses/BadRequest' },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '429': { $ref: '#/components/responses/TooManyRequests' },
} as const;

function jsonArrayFieldResponse(description: string, fieldName: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            [fieldName]: {
              type: 'array',
              items: { type: 'object', additionalProperties: true },
            },
          },
          additionalProperties: true,
        },
      },
    },
  };
}

function getSupabaseAuthCookieName(supabaseUrl: string): string {
  try {
    const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
    if (projectRef) {
      return `sb-${projectRef}-auth-token`;
    }
  } catch {
    // Fallback to generic Supabase SSR cookie template when URL is malformed.
  }
  return 'sb-<project-ref>-auth-token';
}

export function buildPlatformOpenApiDocument(baseUrl: string) {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    'https://placeholder.supabase.co';
  const oauthMetadata = buildOAuthAuthorizationServerMetadata({
    baseUrl,
    supabaseUrl,
  });
  const authCookieName = getSupabaseAuthCookieName(supabaseUrl);

  return {
    openapi: '3.1.0',
    info: {
      title: 'Baci Platform API',
      version: AGENTIC_API_VERSION,
      description:
        'Public discovery and authenticated merchant dashboard APIs for the Baci platform (usebaci.com). Storefront-specific agentic checkout and read-only MCP endpoints are served on each published merchant storefront host. Deprecated API versions receive at least 90 days advance notice via RFC 8594 Deprecation, Sunset, and Link headers.',
      'x-deprecation-policy': OPENAPI_DEPRECATION_POLICY,
    },
    externalDocs: OPENAPI_EXTERNAL_DOCS,
    servers: [{ url: baseUrl }],
    paths: {
      '/.well-known/api-catalog': {
        get: {
          operationId: 'getApiCatalog',
          summary: 'Fetch RFC 9727 API catalog linkset',
          description:
            'Returns the RFC 9727 linkset pointing agents to OpenAPI documentation, auth guides, and status endpoints.',
          responses: {
            '200': {
              description: 'RFC 9727 API catalog linkset',
              content: {
                'application/linkset+json': {
                  schema: {
                    type: 'object',
                    required: ['linkset'],
                    properties: {
                      linkset: {
                        type: 'array',
                        items: { type: 'object', additionalProperties: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/.well-known/oauth-authorization-server': {
        get: {
          operationId: 'getOAuthAuthorizationServerMetadata',
          summary: 'Fetch RFC 8414 OAuth 2.0 authorization server metadata',
          description:
            'Returns OAuth 2.0 issuer, authorization/token endpoints, PKCE S256 support, and supported scopes.',
          responses: {
            '200': {
              description: 'OAuth 2.0 authorization server metadata',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: [
                      'issuer',
                      'authorization_endpoint',
                      'token_endpoint',
                    ],
                    properties: {
                      issuer: { type: 'string', format: 'uri' },
                      authorization_endpoint: { type: 'string', format: 'uri' },
                      token_endpoint: { type: 'string', format: 'uri' },
                    },
                    additionalProperties: true,
                  },
                },
              },
            },
          },
        },
      },
      '/.well-known/agent-skills/index.json': {
        get: {
          operationId: 'getAgentSkillsIndex',
          summary: 'Fetch Baci agent skills index',
          description:
            'Returns the machine-readable list of Baci agent skills with SHA-256 digests and invocation guidance.',
          responses: {
            '200': jsonArrayFieldResponse('Agent skills index', 'skills'),
          },
        },
      },
      '/api/products': {
        get: {
          operationId: 'listMerchantProducts',
          summary: 'List products for the authenticated merchant',
          description:
            'Returns paginated catalog products scoped to the cookie-authenticated merchant dashboard session.',
          security: [{ merchantSessionCookie: [] }],
          parameters: [...PRODUCT_LIST_PARAMETERS],
          responses: {
            '200': jsonArrayFieldResponse(
              'Paginated merchant products',
              'products'
            ),
            ...AUTHENTICATED_ERROR_RESPONSES,
          },
        },
      },
      '/api/orders': {
        get: {
          operationId: 'listMerchantOrders',
          summary: 'List orders for the authenticated merchant',
          description:
            'Returns merchant orders filtered by payment status, shipping status, or search term for the cookie-authenticated merchant dashboard session.',
          security: [{ merchantSessionCookie: [] }],
          parameters: [...ORDER_LIST_PARAMETERS],
          responses: {
            '200': jsonArrayFieldResponse('Merchant orders', 'orders'),
            ...AUTHENTICATED_ERROR_RESPONSES,
          },
        },
      },
    },
    components: {
      headers: OPENAPI_COMPONENT_HEADERS,
      securitySchemes: {
        merchantSessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: authCookieName,
          description: `Authenticated merchant dashboard session issued by @supabase/ssr. Send the encoded session cookie \`${authCookieName}\` (or its numbered chunk cookies \`${authCookieName}.0\`, \`${authCookieName}.1\`, ... when chunked).`,
        },
        baciOAuth2: {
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
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: { type: 'string' },
            code: { type: 'string' },
            message: { type: 'string' },
            details: { type: 'object', additionalProperties: true },
          },
          additionalProperties: true,
        },
      },
      responses: {
        BadRequest: {
          description: 'Invalid request parameters or payload',
          content: JSON_ERROR_RESPONSE,
        },
        Unauthorized: {
          description: 'Authentication credentials are missing or invalid',
          content: JSON_ERROR_RESPONSE,
        },
        Forbidden: {
          description: 'Caller lacks required merchant permission',
          content: JSON_ERROR_RESPONSE,
        },
        TooManyRequests: {
          description: 'Rate limit exceeded',
          headers: OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
          content: JSON_ERROR_RESPONSE,
        },
      },
    },
  };
}
