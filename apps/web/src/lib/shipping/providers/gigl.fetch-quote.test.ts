import { describe, expect, it, vi } from 'vitest';
import { GiglDeliveryType, PickupOptions } from './gigl.constants';
import { fetchGiglQuote } from './gigl.fetch-quote';
import { quoteRequest } from './gigl.test-helpers';

describe('fetchGiglQuote', () => {
  it('bundles a 10% platform margin onto the provider tariff', async () => {
    const apiClient = {
      baseUrl: 'https://gigl.example',
      currentToken: null,
      safeFetchEnvelopeWithAccessToken: vi.fn().mockResolvedValue({
        envelope: { status: 200, data: { GrandTotal: 10000 } },
        response: new Response('{}', { status: 200 }),
      }),
      parseEnvelopeData: vi.fn().mockReturnValue({ GrandTotal: 10000 }),
    };
    const station = { StationId: 4, StationName: 'LAGOS', StateName: 'LAGOS' };
    const quote = await fetchGiglQuote(
      apiClient as never,
      {
        log: vi.fn(),
        generateQuoteId: vi.fn().mockReturnValue('q'),
        getQuoteExpiry: vi.fn().mockReturnValue(new Date()),
      } as never,
      { token: 'token' } as never,
      quoteRequest,
      station as never,
      station as never,
      PickupOptions.HomeDelivery,
      GiglDeliveryType.GoStandard,
      1,
      new AbortController().signal
    );
    expect(quote).toMatchObject({
      price: 11000,
      providerCost: 10000,
      platformMargin: 1000,
      marginBasisPoints: 1000,
      pricingVersion: 'gigl_platform_margin_v1',
    });
  });

  it('throws for a non-successful provider response so failures surface', async () => {
    const log = vi.fn();
    const apiClient = {
      baseUrl: 'https://gigl.example',
      currentToken: null,
      safeFetchEnvelopeWithAccessToken: vi.fn().mockResolvedValue({
        envelope: null,
        response: new Response('unavailable', { status: 503 }),
      }),
    };
    const station = {
      StationId: 4,
      StationName: 'LAGOS',
      StationCode: undefined,
      State: undefined,
      StateName: 'LAGOS',
      City: undefined,
      Address: undefined,
      Latitude: undefined,
      Longitude: undefined,
    };

    await expect(
      fetchGiglQuote(
        apiClient as never,
        { log, generateQuoteId: vi.fn(), getQuoteExpiry: vi.fn() } as never,
        { token: 'token' } as never,
        quoteRequest,
        station,
        station,
        PickupOptions.HomeDelivery,
        GiglDeliveryType.GoStandard,
        1,
        new AbortController().signal
      )
    ).rejects.toThrow('GIGL quote request failed (503)');
    expect(log).toHaveBeenCalledWith(
      'warn',
      'GIGL quote request failed',
      expect.objectContaining({ status: 503 })
    );
    expect(log).toHaveBeenCalledWith(
      'error',
      'Error fetching GIGL quote',
      expect.objectContaining({
        error: expect.stringContaining('GIGL quote request failed (503)'),
      })
    );
  });

  function callFetchQuoteWithMock(
    safeFetchEnvelopeWithAccessToken: ReturnType<typeof vi.fn>,
    log = vi.fn(),
    signal = new AbortController().signal,
    quoteId = 'quote-retry-test'
  ) {
    const apiClient = {
      baseUrl: 'https://gigl.test',
      parseEnvelopeData: vi.fn(
        (envelope: { data?: unknown }) => envelope?.data
      ),
      safeFetchEnvelopeWithAccessToken,
    } as unknown as Parameters<typeof fetchGiglQuote>[0];

    return fetchGiglQuote(
      apiClient,
      {
        generateQuoteId: () => quoteId,
        getQuoteExpiry: () => new Date('2026-12-09T00:00:00.000Z'),
        log,
        safeFetch: vi.fn(),
      },
      {
        customerType: 1,
        expiresAt: Date.now() + 60_000,
        token: 'token-1',
        userChannelCode: 'WEB',
      },
      {
        items: [{ name: 'Phone', quantity: 1, value: 10000, weight: 1 }],
        sessionId: 'session-1',
        shipmentType: 'domestic',
        receiver: {
          address: '12 Allen Ave',
          city: 'Ikeja',
          country: 'Nigeria',
          countryCode: 'NG',
          name: 'Customer',
          phone: '08000000000',
          state: 'Lagos',
        },
        sender: {
          address: '1 Broad St',
          city: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
          name: 'Merchant',
          phone: '08000000001',
          state: 'Lagos',
        },
      },
      { StationId: 1, StationName: 'Lagos' } as Parameters<
        typeof fetchGiglQuote
      >[4],
      { StationId: 2, StationName: 'Ikeja' } as Parameters<
        typeof fetchGiglQuote
      >[5],
      0 as Parameters<typeof fetchGiglQuote>[6],
      0 as Parameters<typeof fetchGiglQuote>[7],
      1,
      signal
    );
  }

  it.each([
    502, 503, 504,
  ])('retries once on transient %i and returns the quote when retry succeeds', async (status) => {
    const log = vi.fn();
    const safeFetchEnvelopeWithAccessToken = vi
      .fn()
      .mockResolvedValueOnce({
        envelope: null,
        response: new Response('upstream error', { status }),
      })
      .mockResolvedValueOnce({
        envelope: { status: 200, data: { GrandTotal: 3000 } },
        response: new Response('{}', { status: 200 }),
      });

    const quote = await callFetchQuoteWithMock(
      safeFetchEnvelopeWithAccessToken,
      log,
      new AbortController().signal,
      'quote-retry-1'
    );

    expect(safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(2);
    expect(quote).toMatchObject({
      currency: 'NGN',
      id: 'quote-retry-1',
      price: 3300,
    });
    expect(log).toHaveBeenCalledWith(
      'warn',
      'GIGL quote request failed; retrying',
      {
        attempt: 1,
        status,
      }
    );
    expect(log).not.toHaveBeenCalledWith(
      'error',
      'Error fetching GIGL quote',
      expect.anything()
    );
  });

  it('does not retry non-retryable 400 responses', async () => {
    const log = vi.fn();
    const safeFetchEnvelopeWithAccessToken = vi.fn().mockResolvedValueOnce({
      envelope: null,
      response: new Response('bad request', { status: 400 }),
    });

    await expect(
      callFetchQuoteWithMock(
        safeFetchEnvelopeWithAccessToken,
        log,
        new AbortController().signal,
        'quote-400'
      )
    ).rejects.toThrow('GIGL quote request failed (400)');

    expect(safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(1);
  });

  it('does not retry when signal aborts after a transient failure', async () => {
    const log = vi.fn();
    const controller = new AbortController();
    const safeFetchEnvelopeWithAccessToken = vi
      .fn()
      .mockImplementation(async () => {
        controller.abort(new DOMException('Timed out', 'TimeoutError'));
        return {
          envelope: null,
          response: new Response('unavailable', { status: 503 }),
        };
      });

    await expect(
      callFetchQuoteWithMock(
        safeFetchEnvelopeWithAccessToken,
        log,
        controller.signal,
        'quote-aborted'
      )
    ).rejects.toMatchObject({ message: 'Timed out', name: 'TimeoutError' });

    expect(safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('exhausts the single retry on repeated 503 responses and logs final failure', async () => {
    const log = vi.fn();
    const safeFetchEnvelopeWithAccessToken = vi
      .fn()
      .mockImplementation(async () => ({
        envelope: null,
        response: new Response('unavailable', { status: 503 }),
      }));

    await expect(
      callFetchQuoteWithMock(
        safeFetchEnvelopeWithAccessToken,
        log,
        new AbortController().signal,
        'quote-503-exhausted'
      )
    ).rejects.toThrow('GIGL quote request failed (503)');

    expect(safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('warn', 'GIGL quote request failed', {
      status: 503,
      error: 'unavailable',
    });
    expect(log).toHaveBeenCalledWith('error', 'Error fetching GIGL quote', {
      error: 'Error: GIGL quote request failed (503)',
    });
  });

  it('aborts during the retry delay without issuing a second attempt', async () => {
    vi.useFakeTimers();
    try {
      const log = vi.fn();
      const controller = new AbortController();
      const safeFetchEnvelopeWithAccessToken = vi.fn().mockResolvedValueOnce({
        envelope: null,
        response: new Response('unavailable', { status: 503 }),
      });

      const quotePromise = callFetchQuoteWithMock(
        safeFetchEnvelopeWithAccessToken,
        log,
        controller.signal,
        'quote-backoff-abort'
      );
      const rejection = expect(quotePromise).rejects.toMatchObject({
        message: 'Cancelled mid-backoff',
        name: 'AbortError',
      });

      await vi.advanceTimersByTimeAsync(10);
      controller.abort(new DOMException('Cancelled mid-backoff', 'AbortError'));
      await rejection;

      expect(safeFetchEnvelopeWithAccessToken).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(
        'warn',
        'GIGL quote request failed; retrying',
        { attempt: 1, status: 503 }
      );
      expect(log).not.toHaveBeenCalledWith(
        'error',
        'Error fetching GIGL quote',
        expect.anything()
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the refreshed apiClient.currentToken on retry after an in-flight token update', async () => {
    const log = vi.fn();
    const initialToken = { token: 'expired-token' };
    const refreshedToken = { token: 'refreshed-token' };
    const seenTokens: Array<string | undefined> = [];
    const apiClient = {
      baseUrl: 'https://gigl.example',
      currentToken: initialToken,
      parseEnvelopeData: vi.fn(
        (envelope: { data?: unknown }) => envelope?.data
      ),
      safeFetchEnvelopeWithAccessToken: vi.fn(
        async (_url: string, tokenArg: { token?: string }) => {
          seenTokens.push(tokenArg.token);
          if (seenTokens.length === 1) {
            apiClient.currentToken = refreshedToken;
            return {
              envelope: null,
              response: new Response('upstream unavailable', { status: 503 }),
            };
          }
          return {
            envelope: { status: 200, data: { GrandTotal: 3000 } },
            response: new Response('{}', { status: 200 }),
          };
        }
      ),
    };

    const quote = await fetchGiglQuote(
      apiClient as unknown as Parameters<typeof fetchGiglQuote>[0],
      {
        generateQuoteId: () => 'quote-refreshed-token',
        getQuoteExpiry: () => new Date('2026-12-09T00:00:00.000Z'),
        log,
        safeFetch: vi.fn(),
      },
      initialToken as unknown as Parameters<typeof fetchGiglQuote>[2],
      quoteRequest,
      { StationId: 1, StationName: 'Lagos' } as Parameters<
        typeof fetchGiglQuote
      >[4],
      { StationId: 2, StationName: 'Ikeja' } as Parameters<
        typeof fetchGiglQuote
      >[5],
      PickupOptions.HomeDelivery,
      GiglDeliveryType.GoStandard,
      1,
      new AbortController().signal
    );

    expect(seenTokens).toEqual(['expired-token', 'refreshed-token']);
    expect(quote).toMatchObject({ currency: 'NGN', price: 3300 });
  });
});
