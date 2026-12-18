import { buildCheckoutCompleteRequestSchema } from '@/app/openapi.json/checkout-complete-request-schema';
import {
  buildStorefrontOpenApiSecuritySchemes,
  IDEMPOTENCY_KEY_PARAMETER_REF,
  OPENAPI_COMPONENT_HEADERS,
  OPENAPI_DEPRECATION_POLICY,
  OPENAPI_IDEMPOTENCY_KEY_PARAMETER,
  OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
} from '@/app/openapi.json/openapi-policy';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';

export { IDEMPOTENCY_KEY_PARAMETER_REF };

export const OPENAPI_CONTRACT_VERSION = AGENTIC_API_VERSION;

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

export function buildOpenApiComponents(
  paystackDvaPaused: boolean,
  baseUrl = 'https://ogabassey.com'
) {
  return {
    securitySchemes: buildStorefrontOpenApiSecuritySchemes(baseUrl),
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
      IdempotencyKey: OPENAPI_IDEMPOTENCY_KEY_PARAMETER,
      ApiVersion: {
        name: 'Api-Version',
        in: 'header',
        required: true,
        description:
          'Required date-based API contract version (YYYY-MM-DD) verified by request integrity signing.',
        schema: {
          type: 'string',
          enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
          default: OPENAPI_CONTRACT_VERSION,
        },
      },
    },
    headers: OPENAPI_COMPONENT_HEADERS,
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
      TooManyRequests: {
        ...buildErrorResponseDefinition(
          'Rate limit exceeded; honor Retry-After and RateLimit-* headers before retrying'
        ),
        headers: OPENAPI_RATE_LIMIT_RESPONSE_HEADERS,
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        additionalProperties: true,
        properties: {
          error: {
            type: 'string',
            description: 'Short machine-readable error summary',
          },
          code: {
            type: 'string',
            description: 'Optional stable application error code',
          },
          message: {
            type: 'string',
            description: 'Optional human-readable explanation of the error',
          },
          details: {
            type: 'object',
            additionalProperties: true,
            description: 'Optional field validation or conflict metadata',
          },
          request_id: {
            type: 'string',
            description: 'Optional correlation identifier for tracing',
          },
        },
      },
      CatalogSearchRequest: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, pattern: '\\S' },
          filters: { type: 'object', additionalProperties: true },
          pagination: { type: 'object', additionalProperties: true },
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
      },
      CatalogLookupRequest: {
        type: 'object',
        properties: {
          ids: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: { type: 'string', minLength: 1 },
          },
          filters: { type: 'object', additionalProperties: true },
        },
        required: ['ids'],
      },
      CatalogProductRequest: {
        type: 'object',
        properties: {
          id: { type: 'string', minLength: 1 },
          filters: { type: 'object', additionalProperties: true },
          preferences: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
          },
          selected: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', minLength: 1 },
                label: { type: 'string', minLength: 1 },
                name: { type: 'string', minLength: 1 },
              },
              required: ['label', 'name'],
            },
          },
        },
        required: ['id'],
      },
      CheckoutSessionRequest: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', minLength: 1 },
                quantity: { type: 'integer', minimum: 1, maximum: 20 },
              },
              required: ['id', 'quantity'],
            },
          },
          shipping_address: {
            type: 'object',
            additionalProperties: true,
          },
          currency: { type: 'string' },
        },
        required: ['items'],
      },
      CheckoutSessionUpdateRequest: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', minLength: 1 },
                quantity: { type: 'integer', minimum: 1 },
              },
              required: ['id', 'quantity'],
            },
          },
          shipping_address: {
            type: 'object',
            additionalProperties: true,
          },
          fulfillment_option_id: {
            type: ['string', 'null'],
          },
        },
      },
      CheckoutCompleteRequest:
        buildCheckoutCompleteRequestSchema(paystackDvaPaused),
    },
  };
}

export function isServedByAgenticHandlers({
  configuredSlug,
  isOgabasseyHost,
  merchantSlug,
}: {
  configuredSlug?: string | null;
  isOgabasseyHost: boolean;
  merchantSlug?: string | null;
}): boolean {
  const normalizedConfiguredSlug = configuredSlug?.trim().toLowerCase();
  const normalizedMerchantSlug = merchantSlug?.trim().toLowerCase();

  if (normalizedConfiguredSlug) {
    if (normalizedMerchantSlug) {
      return normalizedMerchantSlug === normalizedConfiguredSlug;
    }
    return isOgabasseyHost && normalizedConfiguredSlug === 'ogabassey';
  }

  return isOgabasseyHost;
}

export function buildOpenApiUnavailableResponse(
  headers: Record<string, string>
) {
  return {
    body: { error: 'Agentic commerce API is not enabled for this storefront' },
    init: {
      status: 404,
      headers: {
        ...headers,
        'X-Robots-Tag': 'noindex, noarchive',
      },
    },
  };
}

export function buildOpenApiInfo(storeName: string) {
  return {
    title: `${storeName} Agentic Commerce API`,
    version: OPENAPI_CONTRACT_VERSION,
    description: `Machine-readable description of ${storeName} catalog, checkout, and order routes for approved agents. Requests must send a supported date-based contract version via the Api-Version header. Breaking changes ship under a new version date with at least ${OPENAPI_DEPRECATION_POLICY.minimum_notice_days} days advance notice using RFC 8594 Deprecation, Sunset, and Link response headers (${OPENAPI_DEPRECATION_POLICY.policy_url}).`,
    'x-deprecation-policy': OPENAPI_DEPRECATION_POLICY,
  };
}
