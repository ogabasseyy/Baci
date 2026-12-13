import {
  OPENAPI_COMPONENT_HEADERS,
  OPENAPI_DEPRECATION_POLICY,
  OPENAPI_EXTERNAL_DOCS,
  OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
} from '@/app/openapi.json/openapi-policy';
import { env } from '@/env';
import { AGENTIC_API_VERSION } from '@/lib/agentic/api-versions';
import { buildOAuthAuthorizationServerMetadata } from '@/lib/agentic/oauth-authorization-server-metadata';

const JSON_ERROR_RESPONSE = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  },
} as const;

const PAGINATION_PARAMETERS = [
  {
    name: 'limit',
    in: 'query',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100 },
    description: 'Maximum number of records to return per page.',
  },
  {
    name: 'page',
    in: 'query',
    required: false,
    schema: { type: 'integer', minimum: 1 },
    description: '1-based page number.',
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

export function buildPlatformOpenApiDocument(baseUrl: string) {
  const oauthMetadata = buildOAuthAuthorizationServerMetadata({
    baseUrl,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
  });

  return {
    openapi: '3.1.0',
    info: {
      title: 'Baci Platform API',
      version: AGENTIC_API_VERSION,
      description:
        'Public discovery and authenticated merchant commerce APIs for the Baci platform (usebaci.com). Storefront-specific agentic checkout and read-only MCP endpoints are served on each published merchant storefront host. Deprecated API versions receive at least 90 days advance notice via RFC 8594 Deprecation, Sunset, and Link headers.',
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
      '/.well-known/oauth-protected-resource': {
        get: {
          operationId: 'getOAuthProtectedResourceMetadata',
          summary: 'Fetch RFC 9728 OAuth 2.0 protected resource metadata',
          description:
            'Returns OAuth 2.0 protected resource metadata and authorized issuers for Baci APIs.',
          responses: {
            '200': {
              description: 'OAuth 2.0 protected resource metadata',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      resource: { type: 'string', format: 'uri' },
                      authorization_servers: {
                        type: 'array',
                        items: { type: 'string', format: 'uri' },
                      },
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
            'Returns paginated catalog products scoped to the authenticated merchant account.',
          security: [{ baciOAuth2: ['catalog:read'] }, { bearerAuth: [] }],
          parameters: [...PAGINATION_PARAMETERS],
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
            'Returns paginated merchant orders with fulfillment and payment status.',
          security: [{ baciOAuth2: ['orders:read'] }, { bearerAuth: [] }],
          parameters: [...PAGINATION_PARAMETERS],
          responses: {
            '200': jsonArrayFieldResponse(
              'Paginated merchant orders',
              'orders'
            ),
            ...AUTHENTICATED_ERROR_RESPONSES,
          },
        },
      },
    },
    components: {
      headers: OPENAPI_COMPONENT_HEADERS,
      securitySchemes: {
        baciOAuth2: {
          type: 'oauth2',
          description:
            'Scoped OAuth 2.0 / Bearer access tokens enforcing least-privilege merchant permissions.',
          flows: {
            authorizationCode: {
              authorizationUrl: oauthMetadata.authorization_endpoint,
              tokenUrl: oauthMetadata.token_endpoint,
              scopes: {
                openid: 'OpenID Connect authentication scope',
                email: 'Read the authenticated merchant email address',
                profile: 'Read the authenticated merchant profile',
                offline_access: 'Request refresh tokens for long-lived access',
                'catalog:read':
                  'Read merchant products, categories, and inventory',
                'catalog:write': 'Create and update merchant catalog items',
                'orders:read': 'Read merchant orders and fulfillment status',
                'orders:write': 'Create and update merchant orders',
                'storefront:read':
                  'Read public storefront discovery manifests and metadata',
              },
            },
          },
        },
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description:
            'Merchant session or API bearer token sent in the Authorization header.',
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
          description: 'Caller lacks required scope or merchant permission',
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
