import { NextResponse } from 'next/server';
import {
  API_VERSION_PARAMETER_REF,
  buildErrorResponseDefinition,
  buildOpenApiComponents,
  buildOpenApiInfo,
  buildOpenApiUnavailableResponse,
  IDEMPOTENCY_KEY_PARAMETER_REF,
  isServedByAgenticHandlers,
  RESOURCE_ERROR_RESPONSES,
  STANDARD_ERROR_RESPONSES,
} from '@/app/openapi.json/openapi-components';
import {
  buildOpenApiResponseHeaders,
  OPENAPI_EXTERNAL_DOCS,
} from '@/app/openapi.json/openapi-policy';
import { buildPlatformOpenApiDocument } from '@/app/openapi.json/platform-openapi';
import { getConfiguredAgenticMerchantSlug } from '@/lib/agentic/agentic-merchant-slug';
import { isAgenticPaystackDvaPaused } from '@/lib/agentic/agentic-paystack-dva-paused';
import { withDiscoveryRateLimitHeaders } from '@/lib/agentic/agentic-response-headers';
import { checkoutCompletePaymentInfo } from '@/lib/agentic/mpp-checkout-payment-info';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

function jsonSuccessResponse(description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: { type: 'object', additionalProperties: true },
      },
    },
  };
}

function buildOpenApiDocument(baseUrl: string, storeName: string) {
  const paystackDvaPaused = isAgenticPaystackDvaPaused();

  return {
    openapi: '3.1.0',
    info: buildOpenApiInfo(storeName),
    externalDocs: OPENAPI_EXTERNAL_DOCS,
    servers: [{ url: baseUrl }],
    paths: {
      '/api/agentic/catalog/search': {
        post: {
          operationId: 'searchCatalog',
          summary: `Search the ${storeName} catalog`,
          security: [{ agenticBearerHmac: [] }],
          parameters: [API_VERSION_PARAMETER_REF],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CatalogSearchRequest' },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse('Catalog search results'),
            ...STANDARD_ERROR_RESPONSES,
          },
        },
      },
      '/api/agentic/catalog/lookup': {
        post: {
          operationId: 'lookupCatalog',
          summary: 'Fetch multiple catalog products by ID',
          security: [{ agenticBearerHmac: [] }],
          parameters: [API_VERSION_PARAMETER_REF],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CatalogLookupRequest' },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse('Catalog products'),
            ...STANDARD_ERROR_RESPONSES,
          },
        },
      },
      '/api/agentic/catalog/product': {
        post: {
          operationId: 'getCatalogProduct',
          summary: 'Fetch a product and its selected variants',
          security: [{ agenticBearerHmac: [] }],
          parameters: [API_VERSION_PARAMETER_REF],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CatalogProductRequest' },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse('Product details'),
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
      },
      '/api/agentic/checkout-sessions': {
        post: {
          operationId: 'createCheckoutSession',
          summary: 'Create a signed checkout session',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            API_VERSION_PARAMETER_REF,
            IDEMPOTENCY_KEY_PARAMETER_REF,
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CheckoutSessionRequest' },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse('Checkout session'),
            ...STANDARD_ERROR_RESPONSES,
            '409': { $ref: '#/components/responses/Conflict' },
          },
        },
      },
      '/api/agentic/checkout-sessions/{id}': {
        get: {
          operationId: 'getCheckoutSession',
          summary: 'Read a signed checkout session',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            { $ref: '#/components/parameters/SessionId' },
            API_VERSION_PARAMETER_REF,
          ],
          responses: {
            '200': jsonSuccessResponse('Checkout session'),
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
        put: {
          operationId: 'updateCheckoutSession',
          summary: 'Update a signed checkout session',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            { $ref: '#/components/parameters/SessionId' },
            API_VERSION_PARAMETER_REF,
            IDEMPOTENCY_KEY_PARAMETER_REF,
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/CheckoutSessionUpdateRequest',
                },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse('Updated checkout session'),
            ...RESOURCE_ERROR_RESPONSES,
            '409': { $ref: '#/components/responses/Conflict' },
          },
        },
      },
      '/api/agentic/checkout-sessions/{id}/complete': {
        post: {
          operationId: 'completeCheckoutSession',
          summary:
            'Complete a signed checkout session and receive payment instructions',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            { $ref: '#/components/parameters/SessionId' },
            API_VERSION_PARAMETER_REF,
            IDEMPOTENCY_KEY_PARAMETER_REF,
          ],
          ...(paystackDvaPaused
            ? {}
            : { 'x-payment-info': checkoutCompletePaymentInfo }),
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/CheckoutCompleteRequest',
                },
              },
            },
          },
          responses: {
            '200': jsonSuccessResponse(
              paystackDvaPaused
                ? 'Order and machine-readable payment instructions'
                : 'Order and machine-readable Paystack bank transfer instructions'
            ),
            ...RESOURCE_ERROR_RESPONSES,
            '402': buildErrorResponseDefinition('Payment Required'),
            '409': { $ref: '#/components/responses/Conflict' },
            '428': { $ref: '#/components/responses/PreconditionRequired' },
          },
        },
      },
      '/api/agentic/orders/{id}': {
        get: {
          operationId: 'getOrder',
          summary: 'Read an order by ID',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            { $ref: '#/components/parameters/OrderId' },
            API_VERSION_PARAMETER_REF,
          ],
          responses: {
            '200': jsonSuccessResponse('Order details'),
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
      },
    },
    components: buildOpenApiComponents(paystackDvaPaused, baseUrl),
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const resolved = await resolveStorefrontAgentMerchant(request);
  const { merchant, hostname, isOgabasseyHost, isStorefrontHost } = resolved;
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'application/json',
  });
  if (blocked) {
    return withDiscoveryRateLimitHeaders(blocked, '/openapi.json');
  }

  const baseUrl = buildRequestBaseUrl(request);
  if (!isStorefrontHost) {
    return NextResponse.json(buildPlatformOpenApiDocument(baseUrl), {
      headers: buildOpenApiResponseHeaders(),
    });
  }

  // `/api/agentic/*` currently resolves the configured merchant; withhold on other hosts.
  if (
    !isServedByAgenticHandlers({
      configuredSlug: getConfiguredAgenticMerchantSlug(),
      isOgabasseyHost,
      merchantSlug: merchant?.slug,
    })
  ) {
    const unavailable = buildOpenApiUnavailableResponse(
      buildOpenApiResponseHeaders()
    );
    return NextResponse.json(unavailable.body, unavailable.init);
  }

  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });

  return NextResponse.json(buildOpenApiDocument(baseUrl, storeName), {
    headers: buildOpenApiResponseHeaders(),
  });
}
