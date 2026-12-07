// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';

describe('GET /openapi.json', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('publishes an OpenAPI description for public agentic commerce routes', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body.openapi).toBe('3.1.0');
    expect(body.info.title).toBe('Ogabassey Agentic Commerce API');
    expect(body.servers).toEqual([{ url: 'https://ogabassey.com' }]);
    expect(body.paths).toMatchObject({
      '/api/agentic/catalog/search': expect.any(Object),
      '/api/agentic/catalog/lookup': expect.any(Object),
      '/api/agentic/catalog/product': expect.any(Object),
      '/api/agentic/checkout-sessions': expect.any(Object),
      '/api/agentic/checkout-sessions/{id}': expect.any(Object),
      '/api/agentic/checkout-sessions/{id}/complete': expect.any(Object),
      '/api/agentic/orders/{id}': expect.any(Object),
    });
    expect(body.paths).not.toHaveProperty('/api/shipping/quote');
    expect(body.paths).not.toHaveProperty('/api/shipping/quotes');
    expect(body.paths['/api/agentic/catalog/search'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(body.paths['/api/agentic/catalog/lookup'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(body.paths['/api/agentic/catalog/product'].post.security).toEqual([
      { agenticBearerHmac: [] },
    ]);
    expect(
      body.paths['/api/agentic/checkout-sessions/{id}/complete'].post
    ).toMatchObject({
      operationId: 'completeCheckoutSession',
      'x-payment-info': {
        intent: 'charge',
        method: 'card',
        amount: null,
        currency: 'NGN',
      },
      responses: {
        '200': expect.any(Object),
        '400': { $ref: '#/components/responses/BadRequest' },
        '401': { $ref: '#/components/responses/Unauthorized' },
        '402': expect.objectContaining({ description: 'Payment Required' }),
        '403': { $ref: '#/components/responses/Forbidden' },
        '404': { $ref: '#/components/responses/NotFound' },
        '409': { $ref: '#/components/responses/Conflict' },
        '428': { $ref: '#/components/responses/PreconditionRequired' },
        '429': { $ref: '#/components/responses/TooManyRequests' },
      },
    });
    expect(body.components.schemas.ErrorResponse).toMatchObject({
      type: 'object',
      required: ['error', 'code', 'message'],
      properties: {
        error: { type: 'string' },
        code: { type: 'string' },
        message: { type: 'string' },
        details: expect.any(Object),
        request_id: { type: 'string' },
      },
    });
    expect(body.components.parameters.ApiVersion).toMatchObject({
      name: 'X-Baci-Api-Version',
      in: 'header',
      required: false,
    });
    for (const pathItem of Object.values(body.paths) as Record<
      string,
      { parameters?: { $ref?: string }[] }
    >[]) {
      for (const operation of Object.values(pathItem)) {
        expect(operation.parameters).toContainEqual({
          $ref: '#/components/parameters/ApiVersion',
        });
      }
    }
    expect(
      body.components.schemas.CheckoutCompleteRequest.properties.payment_data
        .properties.provider.enum
    ).toEqual(['paystack', 'paystack_bank_transfer']);
    expect(body.components.securitySchemes.agenticBearerHmac).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('publishes tenant-neutral OpenAPI info for non-Ogabassey hosts', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://merchant.example.com/openapi.json', {
        headers: { host: 'merchant.example.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.info.title).toBe('Storefront Agentic Commerce API');
    expect(body.info.description).not.toMatch(/ogabassey/i);
    expect(body.servers).toEqual([{ url: 'https://merchant.example.com' }]);
  });

  it('omits DVA providers and payment metadata while the agentic DVA mode is paused', async () => {
    vi.stubEnv('AGENTIC_PAYSTACK_DVA_MODE', 'paused');

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/openapi.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();
    const completeOperation =
      body.paths['/api/agentic/checkout-sessions/{id}/complete'].post;
    const paymentData =
      body.components.schemas.CheckoutCompleteRequest.properties.payment_data;

    expect(response.status).toBe(200);
    expect(completeOperation).not.toHaveProperty('x-payment-info');
    expect(completeOperation.responses['200'].description).not.toContain(
      'Paystack'
    );
    expect(paymentData.properties.provider.enum).toEqual(['pay_on_delivery']);
    expect(paymentData.required).toEqual(['provider']);
  });
});
