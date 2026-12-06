import { describe, expect, it, vi } from 'vitest';
import { initializeCheckoutGateway } from './initialize-checkout-gateway';

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const options = {
  merchantId: 'merchant-1',
  order: { id: 'order-1' },
  currency: 'NGN',
  customerEmail: 'customer@example.com',
  customerName: 'Ada Customer',
  customerPhone: '08000000000',
  gateway: 'paystack' as const,
  billingAddress: { line1: '1 Main St', city: 'Lagos', country: 'NG' },
};

describe('initializeCheckoutGateway', () => {
  it('posts the stamped order and customer context to the selected rail', async () => {
    const request = vi.fn(async () =>
      response({ success: true, authorization_url: 'https://pay.example' })
    ) as unknown as typeof fetch;

    const result = await initializeCheckoutGateway({ ...options, request });

    expect(result).toEqual({
      success: true,
      authorization_url: 'https://pay.example',
    });
    expect(request).toHaveBeenCalledWith(
      '/api/payments/initialize',
      expect.objectContaining({
        body: expect.stringContaining('"order_id":"order-1"'),
      })
    );
    const body = JSON.parse(
      (request as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]
        ?.body as string
    );
    expect(body.channels).toEqual(['card', 'apple_pay', 'google_pay']);
  });

  it('omits Paystack card-only channels for non-Paystack gateways', async () => {
    const request = vi.fn(async () =>
      response({ success: true, checkout_url: 'https://korapay.example' })
    ) as unknown as typeof fetch;

    await initializeCheckoutGateway({
      ...options,
      gateway: 'korapay',
      request,
    });

    const body = JSON.parse(
      (request as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]
        ?.body as string
    );
    expect(body.channels).toBeUndefined();
  });

  it('initializes the saved bank-offer order through Paystack with CSRF', async () => {
    const browserFetch = vi.fn().mockResolvedValue(
      response({
        success: true,
        authorization_url: 'https://checkout.paystack.com/example',
      })
    );
    vi.stubGlobal('document', { cookie: 'csrf-token=proof' });
    vi.stubGlobal('fetch', browserFetch);
    try {
      await initializeCheckoutGateway({
        ...options,
        order: { ...options.order, payment_method: 'bank_card_offer' },
        gateway: 'korapay',
      });
      expect(browserFetch).toHaveBeenCalledExactlyOnceWith(
        '/api/payments/initialize',
        expect.objectContaining({ credentials: 'include' })
      );
      const init = browserFetch.mock.calls[0]?.[1];
      expect(new Headers(init.headers).get('x-csrf-token')).toBe('proof');
      expect(JSON.parse(init.body)).toMatchObject({
        channels: ['card'],
        gateway: 'paystack',
        order_id: 'order-1',
        payment_method: 'bank_card_offer',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    202, 503,
  ])('keeps a bank-offer initialization retry on its order (%s)', async (status) => {
    await expect(
      initializeCheckoutGateway({
        ...options,
        order: { ...options.order, payment_method: 'bank_card_offer' },
        request: vi.fn().mockResolvedValue(response({}, status)),
      })
    ).rejects.toThrow('Retry from the same order');
  });

  it('keeps the initializer failure recoverable by surfacing its safe API message', async () => {
    await expect(
      initializeCheckoutGateway({
        ...options,
        request: vi.fn(async () =>
          response({ error: 'Gateway unavailable' }, 503)
        ) as unknown as typeof fetch,
      })
    ).rejects.toThrow('Gateway unavailable');
  });

  it('shows the payment fallback when an upstream failure returns HTML', async () => {
    const request = vi.fn(
      async () => new Response('<html>Bad Gateway</html>', { status: 502 })
    );

    await expect(
      initializeCheckoutGateway({ ...options, request })
    ).rejects.toThrow('Payment initialization failed');
  });
  it.each([
    '<html>upstream error</html>',
    'null',
    '',
  ])('uses a safe error for an unreadable successful payment response: %s', async (body) => {
    const request = vi.fn(async () => new Response(body, { status: 200 }));
    await expect(
      initializeCheckoutGateway({ ...options, request })
    ).rejects.toThrow('Payment initialization failed');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
