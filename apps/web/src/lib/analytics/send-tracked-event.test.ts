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

import { resetTrackedEventState, sendTrackedEvent } from './send-tracked-event';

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
    resetTrackedEventState();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    resetTrackedEventState();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends with keepalive so an add right before navigation is not cancelled', async () => {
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

    const second = sendTrackedEvent({
      ...addToCart,
      product_name: 'b'.repeat(25_000),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentInit(0).keepalive).toBe(true);
    expect(sentInit(1).keepalive).toBe(false);

    resolveFirst(new Response(null, { status: 200 }));
    await Promise.all([first, second]);

    // Once the first request settles, the 40 KB reservation is released so
    // resending the same 25 KB payload receives keepalive: true.
    await sendTrackedEvent({
      ...addToCart,
      product_name: 'b'.repeat(25_000),
    });
    expect(sentInit(2).keepalive).toBe(true);
  });

  it('deduplicates rapid identical page_view and product_view events within 3 seconds', async () => {
    vi.useFakeTimers();

    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    await sendTrackedEvent({
      ...addToCart,
      event_type: 'product_view',
    });
    await sendTrackedEvent({
      ...addToCart,
      event_type: 'product_view',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After 3 seconds, a new view is recorded again.
    vi.advanceTimersByTime(3_000);
    await sendTrackedEvent({
      event_type: 'page_view',
      merchant_id: 'merchant-1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps passing the current consent flags unchanged', async () => {
    await sendTrackedEvent({ ...addToCart, event_type: 'product_view' });

    const body = JSON.parse(String(sentInit().body));
    expect(body).toMatchObject({
      event_type: 'product_view',
      analytics_consent: true,
      marketing_consent: false,
    });
    expect(body.session_id).toMatch(/^sess_/);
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
