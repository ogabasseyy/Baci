import { buildCheckoutCompleteRequestSchema } from '@/app/openapi.json/checkout-complete-request-schema';

export const OPENAPI_CONTRACT_VERSION = '2026-04-30';

export const API_VERSION_PARAMETER_REF = {
  $ref: '#/components/parameters/ApiVersion',
} as const;

export const STANDARD_ERROR_RESPONSES = {
  '400': { $ref: '#/components/responses/BadRequest' },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '429': { $ref: '#/components/responses/TooManyRequests' },
} as const;

export const RESOURCE_ERROR_RESPONSES = {
  ...STANDARD_ERROR_RESPONSES,
  '404': { $ref: '#/components/responses/NotFound' },
} as const;

export function buildErrorResponseDefinition(description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorResponse' },
      },
    },
  };
}

export function buildOpenApiComponents(paystackDvaPaused: boolean) {
  return {
    securitySchemes: {
      agenticBearerHmac: {
        type: 'http',
        scheme: 'bearer',
        description:
          'Bearer token plus HMAC request-signing headers described in /agent-commerce.json.',
      },
    },
    parameters: {
      SessionId: {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
      },
      OrderId: {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
      },
      ApiVersion: {
        name: 'X-Baci-Api-Version',
        in: 'header',
        required: false,
        description:
          'Optional date-based API contract version (YYYY-MM-DD). Defaults to the latest stable version declared in info.version.',
        schema: {
          type: 'string',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
          default: OPENAPI_CONTRACT_VERSION,
        },
      },
    },
    responses: {
      BadRequest: buildErrorResponseDefinition(
        'Malformed JSON or invalid request parameters'
      ),
      Unauthorized: buildErrorResponseDefinition(
        'Missing, expired, or invalid credentials or HMAC signature'
      ),
      Forbidden: buildErrorResponseDefinition(
        'Denied scope or merchant policy restriction'
      ),
      NotFound: buildErrorResponseDefinition(
        'Requested resource was not found'
      ),
      Conflict: buildErrorResponseDefinition(
        'Recoverable checkout conflict that requires user resolution or retry'
      ),
      PreconditionRequired: buildErrorResponseDefinition(
        'Missing or invalid user confirmation'
      ),
      TooManyRequests: buildErrorResponseDefinition(
        'Rate limit exceeded; honor Retry-After and RateLimit-* headers before retrying'
      ),
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error', 'code', 'message'],
        properties: {
          error: {
            type: 'string',
            description: 'Short machine-readable error summary',
          },
          code: {
            type: 'string',
            description: 'Stable application error code',
          },
          message: {
            type: 'string',
            description: 'Human-readable explanation of the error',
          },
          details: {
            type: 'object',
            additionalProperties: true,
            description: 'Optional field validation or conflict metadata',
          },
          request_id: {
            type: 'string',
            description: 'Correlation identifier for tracing and support',
          },
        },
      },
      CatalogSearchRequest: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          pagination: { type: 'object', additionalProperties: true },
        },
      },
      CatalogLookupRequest: {
        type: 'object',
        properties: {
          ids: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: { type: 'string' },
          },
          filters: { type: 'object', additionalProperties: true },
        },
        required: ['ids'],
      },
      CatalogProductRequest: {
        type: 'object',
        properties: {
          product_id: { type: 'string' },
          selected: {
            type: 'array',
            items: { type: 'object', additionalProperties: true },
          },
        },
      },
      CheckoutSessionRequest: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                quantity: { type: 'integer', minimum: 1 },
              },
              required: ['product_id', 'quantity'],
            },
          },
          shipping_address: {
            type: 'object',
            additionalProperties: true,
          },
        },
        required: ['items'],
      },
      CheckoutCompleteRequest:
        buildCheckoutCompleteRequestSchema(paystackDvaPaused),
    },
  };
}
