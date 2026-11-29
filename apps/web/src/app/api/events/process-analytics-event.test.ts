import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  upsert: vi.fn(),
  from: vi.fn(),
  createServerClient: vi.fn(),
  resolveEventIngressContext: vi.fn(),
  recordAnalyticsDomainEvent: vi.fn(),
  resolveLegacyFanoutContext: vi.fn(),
  isPipelineEnabled: vi.fn(() => false),
  isConversion: vi.fn(() => false),
  isFanoutDisabled: vi.fn(() => false),
  isUnverifiedEnabled: vi.fn(() => false),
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
vi.mock('./resolve-legacy-fanout-context', () => ({
  resolveLegacyFanoutContext: mocks.resolveLegacyFanoutContext,
}));
vi.mock('@/lib/analytics/send-to-ad-platforms', () => ({
  isConversionEvent: () => mocks.isConversion(),
  normalizeEventType: (value: string) => value,
}));
vi.mock('@/lib/events/event-pipeline-config', () => ({
  isEventPipelineEnqueueEnabled: () => mocks.isPipelineEnabled(),
  isLegacyAnalyticsFanoutDisabled: () => mocks.isFanoutDisabled(),
  isUnverifiedEventTelemetryEnabled: () => mocks.isUnverifiedEnabled(),
}));

import {
  createEventBatchContext,
  processAnalyticsEvent,
} from './process-analytics-event';

const MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235';

function makeRequest(headers?: Record<string, string>) {
  return new NextRequest('https://ogabassey.com/api/events', {
    method: 'POST',
    headers: {
      'user-agent': 'Mozilla/5.0',
      ...headers,
    },
  });
}

describe('processAnalyticsEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPipelineEnabled.mockReturnValue(false);
    mocks.isConversion.mockReturnValue(false);
    mocks.isFanoutDisabled.mockReturnValue(false);
    mocks.isUnverifiedEnabled.mockReturnValue(false);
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
    mocks.resolveLegacyFanoutContext.mockResolvedValue(MERCHANT_ID);
  });

  it('reuses ingress context across same-page events in a shared batch context', async () => {
    mocks.isPipelineEnabled.mockReturnValue(true);
    const batchContext = createEventBatchContext();
    const request = makeRequest();

    const first = await processAnalyticsEvent(
      request,
      {
        event_type: 'page_view',
        merchant_id: MERCHANT_ID,
        page_url: 'https://ogabassey.com/smartphones/iphone-15',
      },
      batchContext
    );
    const second = await processAnalyticsEvent(
      request,
      {
        event_type: 'product_view',
        merchant_id: MERCHANT_ID,
        product_id: 'prod-1',
        page_url: 'https://ogabassey.com/smartphones/iphone-15',
      },
      batchContext
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
    expect(mocks.resolveEventIngressContext).toHaveBeenCalledTimes(1);
    expect(mocks.recordAnalyticsDomainEvent).toHaveBeenCalledTimes(2);
  });

  it('returns 403 when ingress context reports merchant_mismatch or unverified merchant', async () => {
    mocks.isPipelineEnabled.mockReturnValue(true);
    mocks.resolveEventIngressContext.mockResolvedValueOnce({
      ok: false,
      code: 'merchant_mismatch',
    });

    const mismatch = await processAnalyticsEvent(makeRequest(), {
      event_type: 'page_view',
      merchant_id: MERCHANT_ID,
    });
    expect(mismatch).toEqual({
      ok: false,
      status: 403,
      body: {
        code: 'merchant_mismatch',
        error: 'Failed to resolve event context',
      },
    });

    mocks.resolveEventIngressContext.mockResolvedValueOnce({
      ok: true,
      merchantId: MERCHANT_ID,
      trustLevel: 'anonymous_client',
      verified: false,
    });

    const unverified = await processAnalyticsEvent(makeRequest(), {
      event_type: 'page_view',
      merchant_id: MERCHANT_ID,
    });
    expect(unverified).toEqual({
      ok: false,
      status: 403,
      body: { error: 'Unverified merchant context' },
    });
  });

  it('returns 500 when legacy persistence fails', async () => {
    mocks.insert.mockResolvedValueOnce({ error: { message: 'db error' } });

    const result = await processAnalyticsEvent(makeRequest(), {
      event_type: 'page_view',
      merchant_id: MERCHANT_ID,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: { error: 'Failed to store event' },
    });
  });

  it('returns a legacyFanout task and caches resolved fanout merchant across batch items', async () => {
    mocks.isConversion.mockReturnValue(true);
    const batchContext = createEventBatchContext();
    const request = makeRequest();

    const first = await processAnalyticsEvent(
      request,
      {
        event_type: 'add_to_cart',
        merchant_id: MERCHANT_ID,
        marketing_consent: true,
        product_id: 'prod-1',
      },
      batchContext
    );
    const second = await processAnalyticsEvent(
      request,
      {
        event_type: 'add_to_cart',
        merchant_id: MERCHANT_ID,
        marketing_consent: true,
        product_id: 'prod-2',
      },
      batchContext
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.legacyFanout?.resolvedMerchantId).toBe(MERCHANT_ID);
      expect(second.legacyFanout?.resolvedMerchantId).toBe(MERCHANT_ID);
    }
    expect(mocks.resolveLegacyFanoutContext).toHaveBeenCalledTimes(1);
  });

  it('skips crawler user agents for non-server events', async () => {
    const result = await processAnalyticsEvent(
      makeRequest({ 'user-agent': 'Googlebot/2.1' }),
      {
        event_type: 'page_view',
        event_id: 'evt-bot-1',
        merchant_id: MERCHANT_ID,
      }
    );

    expect(result).toEqual({ ok: true, eventId: 'evt-bot-1' });
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
