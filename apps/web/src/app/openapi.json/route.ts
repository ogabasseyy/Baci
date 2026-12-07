import { NextResponse } from 'next/server';
import {
  API_VERSION_PARAMETER_REF,
  buildErrorResponseDefinition,
  buildOpenApiComponents,
  OPENAPI_CONTRACT_VERSION,
  RESOURCE_ERROR_RESPONSES,
  STANDARD_ERROR_RESPONSES,
} from '@/app/openapi.json/openapi-components';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { isAgenticPaystackDvaPaused } from '@/lib/agentic/agentic-paystack-dva-paused';
import { checkoutCompletePaymentInfo } from '@/lib/agentic/mpp-checkout-payment-info';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  isStorefrontAgentDiscoveryAllowed,
} from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

function buildOpenApiDocument(baseUrl: string, storeName: string) {
  const paystackDvaPaused = isAgenticPaystackDvaPaused();

  return {
    openapi: '3.1.0',
    info: {
      title: `${storeName} Agentic Commerce API`,
      version: OPENAPI_CONTRACT_VERSION,
      description: `Machine-readable description of ${storeName} catalog, checkout, and order routes for approved agents. Requests may pin a date-based contract version via the X-Baci-Api-Version header.`,
    },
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
            '200': {
              description: 'Catalog search results',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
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
            '200': {
              description: 'Catalog products',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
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
            '200': {
              description: 'Product details',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
      },
      '/api/agentic/checkout-sessions': {
        post: {
          operationId: 'createCheckoutSession',
          summary: 'Create a signed checkout session',
          security: [{ agenticBearerHmac: [] }],
          parameters: [API_VERSION_PARAMETER_REF],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CheckoutSessionRequest' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Checkout session',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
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
            '200': {
              description: 'Checkout session',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
        patch: {
          operationId: 'updateCheckoutSession',
          summary: 'Update a signed checkout session',
          security: [{ agenticBearerHmac: [] }],
          parameters: [
            { $ref: '#/components/parameters/SessionId' },
            API_VERSION_PARAMETER_REF,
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
            '200': {
              description: 'Updated checkout session',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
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
            '200': {
              description: paystackDvaPaused
                ? 'Order and machine-readable payment instructions'
                : 'Order and machine-readable Paystack bank transfer instructions',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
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
            '200': {
              description: 'Order details',
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: true },
                },
              },
            },
            ...RESOURCE_ERROR_RESPONSES,
          },
        },
      },
    },
    components: buildOpenApiComponents(paystackDvaPaused),
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const { merchant, hostname } = await resolveStorefrontAgentMerchant(request);
  if (merchant && !isStorefrontAgentDiscoveryAllowed(merchant)) {
    return buildAgentDiscoveryDisabledResponse();
  }
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });

  return NextResponse.json(
    buildOpenApiDocument(buildRequestBaseUrl(request), storeName),
    {
      headers: AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
    }
  );
}
