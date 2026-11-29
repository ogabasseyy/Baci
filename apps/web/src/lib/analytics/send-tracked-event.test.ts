// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAnalyticsAllowed, mockMarketingAllowed } = vi.hoisted(() => ({
  mockAnalyticsAllowed: vi.fn(() => true),
  mockMarketingAllowed: vi.fn(() => false),
}));

vi.mock('@/lib/analytics-consent', () => ({
  isAnalyticsAllowed: mockAnalyticsAllowed,
}));
vi.mock('@/lib/marketing-consent', () => ({
  isMarketingAllowed: mockMarketingAllowed,
}));

import {
  flushTrackedEvents,
  resetTrackedEventQueue,
  sendTrackedEvent,
} from './send-tracked-event';

const addToCart = {
  event_type: 'add_to_cart',
  merchant_id: 'merchant-1',
  product_id: 'prod-1',
  product_name: 'Phone',
  product_price: 100,
  quantity: 1,
  currency: 'NGN',
} as const;

const fetchMock = vi.fn(
  async (_input: string, _init?: RequestInit) =>
    new Response(null, { status: 200 })
);

function sentInit(callIndex = 0): RequestInit {
  const init = fetchMock.mock.calls[callIndex]?.[1];
  if (!init) {
    throw new Error(`Expected fetch call ${callIndex} to include RequestInit`);
  }
  return init;
}

describe('sendTrackedEvent', () => {
  beforeEach(() => {
    resetTrackedEventQueue();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    resetTrackedEventQueue();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends conversion events immediately with keepalive', async () => {
    await sendTrackedEvent(addToCart);

    expect(fetchMock).toHaveBeenCalledWith('/api/events', expect.anything());
    expect(sentInit().keepalive).toBe(true);
  });

  it('drops keepalive for bodies over the browser keepalive budget', async () => {
    await sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'x'.repeat(70_000),
    });

    expect(sentInit().keepalive).toBe(false);
  });

  it('keeps passing the current consent flags unchanged for single buffered events', async () => {
    vi.useFakeTimers();
    await sendTrackedEvent({ ...addToCart, event_type: 'product_view' });
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_500);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(sentInit().body));
    expect(body).toMatchObject({
      event_type: 'product_view',
      analytics_consent: true,
      marketing_consent: false,
    });
    expect(body.session_id).toMatch(/^sess_/);
  });

  it('batches page_view and product_view into a single POST /api/events request', async () => {
    vi.useFakeTimers();

    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    await sendTrackedEvent({
      ...addToCart,
      event_type: 'product_view',
    });

    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_500);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(sentInit().body));
    expect(body.events).toHaveLength(2);
    expect(body.events[0].event_type).toBe('page_view');
    expect(body.events[1].event_type).toBe('product_view');
    expect(sentInit().keepalive).toBe(true);
  });

  it('flushes buffered events immediately on pagehide', async () => {
    vi.useFakeTimers();

    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('disables keepalive on a concurrent post when in-flight keepalive bytes would exceed 60 KB', async () => {
    let resolveFirst!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        })
    );

    const first = sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'a'.repeat(40_000),
    });
    const flushPromise = flushTrackedEvents();

    const second = sendTrackedEvent({
      ...addToCart,
      product_name: 'b'.repeat(25_000),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentInit(0).keepalive).toBe(true);
    expect(sentInit(1).keepalive).toBe(false);

    resolveFirst(new Response(null, { status: 200 }));
    await Promise.all([first, flushPromise, second]);

    // Once the first request settles, the 40 KB reservation is released so
    // resending the same 25 KB payload receives keepalive: true.
    await sendTrackedEvent({
      ...addToCart,
      product_name: 'b'.repeat(25_000),
    });
    expect(sentInit(2).keepalive).toBe(true);
  });

  it('splits a batch into individual sends when preflight validation returns 400', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 400 }));

    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    await sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'x'.repeat(600),
    });
    await flushTrackedEvents();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(sentInit(1).body)).event_type).toBe('page_view');
    expect(JSON.parse(String(sentInit(2).body)).event_type).toBe('search');
    warn.mockRestore();
  });

  it('never builds an oversized batch when concurrent events trigger overflow flushes', async () => {
    const resolvers: Array<(response: Response) => void> = [];
    const deferredFetch = () =>
      new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    fetchMock
      .mockImplementationOnce(deferredFetch)
      .mockImplementationOnce(deferredFetch)
      .mockImplementationOnce(deferredFetch);

    const p1 = sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'a'.repeat(30_000),
    });
    const p2 = sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'b'.repeat(30_000),
    });
    const p3 = sendTrackedEvent({
      event_type: 'search',
      merchant_id: 'merchant-1',
      search_term: 'c'.repeat(30_000),
    });
    const flushPromise = flushTrackedEvents();

    for (const resolve of resolvers) {
      resolve(new Response(null, { status: 200 }));
    }
    await Promise.all([p1, p2, p3, flushPromise]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i += 1) {
      const body = String(sentInit(i).body);
      expect(new TextEncoder().encode(body).byteLength).toBeLessThanOrEqual(
        64 * 1024
      );
    }
  });

  it('swallows network failures', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(sendTrackedEvent(addToCart)).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it('still sends the event when session storage is blocked', async () => {
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });
    try {
      await sendTrackedEvent(addToCart);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(sentInit().body)).session_id).toBe('');
    } finally {
      getItem.mockRestore();
    }
  });

  describe('bugfix: raw address overwrote the sanitized page_url', () => {
    it('never posts a token or email from the address or referrer', async () => {
      window.history.replaceState(
        null,
        '',
        '/track-order?orderId=1&token=secret-token&email=a%40b.c#frag'
      );
      vi.spyOn(document, 'referrer', 'get').mockReturnValue(
        'https://shop.example.com/pay?trackingToken=ref-secret&utm_source=x'
      );

      await sendTrackedEvent({ ...addToCart, event_type: 'page_view' });
      await flushTrackedEvents();

      const raw = String(sentInit().body);
      const body = JSON.parse(raw);
      expect(raw).not.toContain('secret-token');
      expect(raw).not.toContain('a%40b.c');
      expect(raw).not.toContain('ref-secret');
      expect(body.page_url).toBe('http://localhost:3000/track-order?orderId=1');
      expect(body.referrer).toBe('https://shop.example.com/pay?utm_source=x');
      window.history.replaceState(null, '', '/');
    });
  });
});
