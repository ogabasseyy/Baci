import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  upsert: vi.fn(),
  from: vi.fn(),
  createServerClient: vi.fn(),
  resolveEventIngressContext: vi.fn(),
  recordAnalyticsDomainEvent: vi.fn(),
  isPipelineEnabled: vi.fn(() => false),
}));

vi.mock('@/lib/events/event-ingress-capability', () => ({
  createEventIngressClient: vi.fn(async () => ({ from: mocks.from })),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createServerClient,
}));
vi.mock('@/lib/events/event-ingress-context', () => ({
  resolveEventIngressContext: mocks.resolveEventIngressContext,
}));
vi.mock('@/lib/events/record-analytics-domain-event', () => ({
  recordAnalyticsDomainEvent: mocks.recordAnalyticsDomainEvent,
}));
vi.mock('@/lib/analytics/send-to-ad-platforms', () => ({
  isConversionEvent: () => false,
  normalizeEventType: (value: string) => value,
}));
vi.mock('@/lib/events/event-pipeline-config', () => ({
  isEventPipelineEnqueueEnabled: () => mocks.isPipelineEnabled(),
  isLegacyAnalyticsFanoutDisabled: () => false,
  isUnverifiedEventTelemetryEnabled: () => false,
}));

import { POST } from './route';

const MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235';

function batchRequest(body: unknown, headers?: Record<string, string>) {
  return new NextRequest('https://shop.usebaci.com/api/events', {
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0',
      ...headers,
    },
    method: 'POST',
  });
}

describe('POST /api/events batching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPipelineEnabled.mockReturnValue(false);
    mocks.insert.mockResolvedValue({ error: null });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockReturnValue({
      insert: mocks.insert,
      upsert: mocks.upsert,
    });
    mocks.createServerClient.mockResolvedValue({ from: vi.fn() });
    mocks.resolveEventIngressContext.mockResolvedValue({
      ok: true,
      merchantId: MERCHANT_ID,
      trustLevel: 'verified_storefront',
      verified: true,
    });
    mocks.recordAnalyticsDomainEvent.mockResolvedValue(undefined);
  });

  it('processes a batch of browsing events in a single request', async () => {
    const response = await POST(
      batchRequest({
        events: [
          {
            event_type: 'page_view',
            merchant_id: MERCHANT_ID,
            page_url: 'https://ogabassey.com/smartphones/iphone-15',
          },
          {
            event_type: 'product_view',
            merchant_id: MERCHANT_ID,
            product_id: 'prod-1',
            product_name: 'iPhone 15',
            product_price: 900_000,
            currency: 'NGN',
            page_url: 'https://ogabassey.com/smartphones/iphone-15',
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      processed: 2,
      event_ids: [null, null],
      results: [
        { index: 0, ok: true, event_id: null },
        { index: 1, ok: true, event_id: null },
      ],
    });
    expect(mocks.insert).toHaveBeenCalledTimes(2);
  });

  it('continues processing and returns 207 with per-event outcomes on partial failure', async () => {
    mocks.insert
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { message: 'write failed' } })
      .mockResolvedValueOnce({ error: null });

    const response = await POST(
      batchRequest({
        events: [
          { event_type: 'page_view', merchant_id: MERCHANT_ID },
          { event_type: 'product_view', merchant_id: MERCHANT_ID },
          { event_type: 'search', merchant_id: MERCHANT_ID, search_term: 'tv' },
        ],
      })
    );

    expect(response.status).toBe(207);
    await expect(response.json()).resolves.toEqual({
      success: false,
      processed: 2,
      failed: 1,
      event_ids: [null, null, null],
      results: [
        { index: 0, ok: true, event_id: null },
        { index: 1, ok: false, status: 500, error: 'Failed to store event' },
        { index: 2, ok: true, event_id: null },
      ],
    });
    expect(mocks.insert).toHaveBeenCalledTimes(3);
  });

  it('reuses the resolved ingress context across same-page events in durable mode', async () => {
    mocks.isPipelineEnabled.mockReturnValue(true);

    const response = await POST(
      batchRequest({
        events: [
          {
            event_type: 'page_view',
            merchant_id: MERCHANT_ID,
            page_url: 'https://ogabassey.com/smartphones/iphone-15',
          },
          {
            event_type: 'product_view',
            merchant_id: MERCHANT_ID,
            product_id: 'prod-1',
            page_url: 'https://ogabassey.com/smartphones/iphone-15',
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.processed).toBe(2);
    expect(data.event_ids).toHaveLength(2);
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
    expect(mocks.resolveEventIngressContext).toHaveBeenCalledTimes(1);
    expect(mocks.recordAnalyticsDomainEvent).toHaveBeenCalledTimes(2);
  });

  it('rejects empty or oversized event batches with invalid_input', async () => {
    const emptyResponse = await POST(batchRequest({ events: [] }));
    expect(emptyResponse.status).toBe(400);
    await expect(emptyResponse.json()).resolves.toEqual({
      code: 'invalid_input',
      error: 'Invalid input',
    });

    const tooMany = Array.from({ length: 21 }, () => ({
      event_type: 'page_view',
      merchant_id: MERCHANT_ID,
    }));
    const oversizedResponse = await POST(batchRequest({ events: tooMany }));
    expect(oversizedResponse.status).toBe(400);
    await expect(oversizedResponse.json()).resolves.toEqual({
      code: 'invalid_input',
      error: 'Invalid input',
    });
  });

  it('rejects a batch if any event timestamp is outside the allowed window', async () => {
    const response = await POST(
      batchRequest({
        events: [
          {
            event_type: 'page_view',
            merchant_id: MERCHANT_ID,
            timestamp: '2020-01-01T00:00:00.000Z',
          },
        ],
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Event timestamp outside allowed window',
    });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('skips crawler traffic cleanly for batched browser events', async () => {
    const response = await POST(
      batchRequest(
        {
          events: [
            { event_type: 'page_view', merchant_id: MERCHANT_ID },
            { event_type: 'product_view', merchant_id: MERCHANT_ID },
          ],
        },
        { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' }
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
