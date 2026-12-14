import {
  OPENAPI_COMPONENT_HEADERS,
  OPENAPI_DEPRECATION_POLICY,
  OPENAPI_EXTERNAL_DOCS,
  OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
} from '@/app/openapi.json/openapi-policy';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';
import { buildOAuthAuthorizationServerMetadata } from '@/lib/agentic/oauth-authorization-server-metadata';

const JSON_ERROR_RESPONSE = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
  },
} as const;

const API_VERSION_PARAM_REF = {
  $ref: '#/components/parameters/ApiVersion',
} as const;

const PRODUCT_LIST_PARAMETERS = [
  API_VERSION_PARAM_REF,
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

function queryStringParam(name: string, description: string) {
  return {
    name,
    in: 'query',
    required: false,
    schema: { type: 'string' },
    description,
  } as const;
}

const ORDER_LIST_PARAMETERS = [
  API_VERSION_PARAM_REF,
  queryStringParam('payment_status', 'Optional payment status filter.'),
  queryStringParam('shipping_status', 'Optional shipping status filter.'),
  queryStringParam(
    'search',
    'Optional search filter for order number or customer details.'
  ),
] as const;

const AUTHENTICATED_ERROR_RESPONSES = {
  '400': { $ref: '#/components/responses/BadRequest' },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '429': { $ref: '#/components/responses/TooManyRequests' },
} as const;

function jsonErrorResponse(description: string) {
  return { description, content: JSON_ERROR_RESPONSE };
}

function refResponse(
  description: string,
  schemaName: string,
  mediaType = 'application/json'
) {
  return {
    description,
    content: {
      [mediaType]: {
        schema: { $ref: `#/components/schemas/${schemaName}` },
      },
    },
  };
}

function arrayWrapperSchema(fieldName: string) {
  return {
    type: 'object',
    properties: {
      [fieldName]: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
      },
    },
    additionalProperties: true,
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
          parameters: [API_VERSION_PARAM_REF],
          responses: {
            '200': refResponse(
              'RFC 9727 API catalog linkset',
              'ApiCatalogLinkset',
              'application/linkset+json'
            ),
          },
        },
      },
      '/.well-known/oauth-authorization-server': {
        get: {
          operationId: 'getOAuthAuthorizationServerMetadata',
          summary: 'Fetch RFC 8414 OAuth 2.0 authorization server metadata',
          description:
            'Returns OAuth 2.0 issuer, authorization/token endpoints, PKCE S256 support, and supported scopes.',
          parameters: [API_VERSION_PARAM_REF],
          responses: {
            '200': refResponse(
              'OAuth 2.0 authorization server metadata',
              'OAuthAuthorizationServerMetadata'
            ),
          },
        },
      },
      '/.well-known/agent-skills/index.json': {
        get: {
          operationId: 'getAgentSkillsIndex',
          summary: 'Fetch Baci agent skills index',
          description:
            'Returns the machine-readable list of Baci agent skills with SHA-256 digests and invocation guidance.',
          parameters: [API_VERSION_PARAM_REF],
          responses: {
            '200': refResponse('Agent skills index', 'AgentSkillsIndex'),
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
            '200': refResponse(
              'Paginated merchant products',
              'ProductListResponse'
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
            '200': refResponse('Merchant orders', 'OrderListResponse'),
            ...AUTHENTICATED_ERROR_RESPONSES,
          },
        },
      },
    },
    components: {
      parameters: {
        ApiVersion: {
          name: 'Api-Version',
          in: 'header',
          required: false,
          description:
            'Optional date-based API contract version (YYYY-MM-DD). Deprecated versions receive at least 90 days advance notice via RFC 8594 Deprecation, Sunset, and Link headers.',
          schema: {
            type: 'string',
            enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
            default: AGENTIC_API_VERSION,
          },
        },
      },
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
        ApiCatalogLinkset: {
          type: 'object',
          required: ['linkset'],
          properties: {
            linkset: {
              type: 'array',
              items: { type: 'object', additionalProperties: true },
            },
          },
        },
        OAuthAuthorizationServerMetadata: {
          type: 'object',
          required: ['issuer', 'authorization_endpoint', 'token_endpoint'],
          properties: {
            issuer: { type: 'string', format: 'uri' },
            authorization_endpoint: { type: 'string', format: 'uri' },
            token_endpoint: { type: 'string', format: 'uri' },
          },
          additionalProperties: true,
        },
        AgentSkillsIndex: arrayWrapperSchema('skills'),
        ProductListResponse: arrayWrapperSchema('products'),
        OrderListResponse: arrayWrapperSchema('orders'),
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
        BadRequest: jsonErrorResponse('Invalid request parameters or payload'),
        Unauthorized: jsonErrorResponse(
          'Authentication credentials are missing or invalid'
        ),
        Forbidden: jsonErrorResponse(
          'Caller lacks required merchant permission'
        ),
        TooManyRequests: {
          ...jsonErrorResponse('Rate limit exceeded'),
          headers: OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
        },
      },
    },
  };
}
