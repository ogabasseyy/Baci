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
import { getConfiguredAgenticMerchantSlug } from '@/lib/agentic/merchant-context';
import { checkoutCompletePaymentInfo } from '@/lib/agentic/mpp-checkout-payment-info';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

function buildOpenApiDocument(baseUrl: string, storeName: string) {
  const paystackDvaPaused = isAgenticPaystackDvaPaused();

  return {
    openapi: '3.1.0',
    info: {
      title: `${storeName} Agentic Commerce API`,
      version: OPENAPI_CONTRACT_VERSION,
      description: `Machine-readable description of ${storeName} catalog, checkout, and order routes for approved agents. Requests must send a supported date-based contract version via the Api-Version header.`,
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
        put: {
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
                schema: {
                  $ref: '#/components/schemas/CheckoutSessionUpdateRequest',
                },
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

function isServedByAgenticHandlers({
  isOgabasseyHost,
  merchantSlug,
}: {
  isOgabasseyHost: boolean;
  merchantSlug?: string | null;
}): boolean {
  const configuredSlug = getConfiguredAgenticMerchantSlug()
    ?.trim()
    .toLowerCase();
  const normalizedMerchantSlug = merchantSlug?.trim().toLowerCase();

  if (configuredSlug) {
    if (normalizedMerchantSlug) {
      return normalizedMerchantSlug === configuredSlug;
    }
    return isOgabasseyHost && configuredSlug === 'ogabassey';
  }

  return isOgabasseyHost;
}

export async function GET(request: Request): Promise<NextResponse> {
  const resolved = await resolveStorefrontAgentMerchant(request);
  const { merchant, hostname, isOgabasseyHost } = resolved;
  if (shouldBlockStorefrontAgentDiscovery(resolved)) {
    return buildAgentDiscoveryDisabledResponse();
  }

  // The `/api/agentic/*` route handlers currently resolve the single configured
  // merchant (`resolveAgenticMerchantContextFromRpc`). Withhold OpenAPI on
  // hosts not served by those handlers so agents are never directed to another
  // merchant's catalog under the current host's name.
  if (
    !isServedByAgenticHandlers({
      isOgabasseyHost,
      merchantSlug: merchant?.slug,
    })
  ) {
    return NextResponse.json(
      { error: 'Agentic commerce API is not enabled for this storefront' },
      {
        status: 404,
        headers: {
          'Cache-Control': 'no-store',
          'Vercel-CDN-Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, noarchive',
        },
      }
    );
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
